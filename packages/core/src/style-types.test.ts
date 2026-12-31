// The names, keywords and units of the style types against the native CSS checker, in both directions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'vitest';
import { parseSync } from '../../compiler/src/index.ts';
import { nativeTool } from '../../cli/src/toolchain.ts';
import {
  engineStyleDts,
  styleObjectName,
  stylePropertiesJs,
  styleProperties,
} from '../../../tools/style-properties.ts';
import { isUnitless, toCssPropName } from './signal/extra-css.js';
import { ENUM_TABLES } from './signal/inline-style-contract.js';
import { validateStyleProperty } from './style.js';

const globals = globalThis as { __bn?: unknown };
afterEach(() => {
  delete globals.__bn;
});

const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const lintCss = (args: string[], input = '') =>
  execFileSync(nativeTool('bake-css-lint'), args, { input, encoding: 'utf8', maxBuffer: 1 << 28 });
const features = JSON.parse(lintCss(['--supported-features']));

// The types as the parser reads them, so a keyword cannot be missed or stay on a list.
const declared = new Map<string, any>();
for (const file of ['./engine-style.d.ts', './style.d.ts']) {
  for (const node of parseSync('style.ts', source(file)).program.body as any[]) {
    const it = node.declaration ?? node;
    if (it.type === 'TSTypeAliasDeclaration') declared.set(it.id.name, it.typeAnnotation);
    if (it.type === 'TSInterfaceDeclaration') declared.set(it.id.name, it.body.body);
  }
}
const members: any[] = [...declared.get('EngineStyle'), ...declared.get('ViewStyle')];

interface Values {
  keywords: string[];
  /** The texts after the number in `${number}px`; '' for a number as text. */
  suffixes: string[];
  /** The type takes any text, or a value that is no CSS text. */
  open: boolean;
}

function read(type: any): Values {
  const out: Values = { keywords: [], suffixes: [], open: false };
  const add = (from: Values) => {
    out.keywords.push(...from.keywords);
    out.suffixes.push(...from.suffixes);
    out.open ||= from.open;
  };
  if (type.type === 'TSUnionType') for (const part of type.types) add(read(part));
  else if (type.type === 'TSTypeReference' && declared.has(type.typeName.name))
    add(read(declared.get(type.typeName.name)));
  else if (type.type === 'TSLiteralType' && typeof type.literal.value === 'string')
    out.keywords.push(type.literal.value);
  else if (type.type === 'TSTemplateLiteralType' || type.literal?.type === 'TemplateLiteral') {
    const { quasis, types, expressions } = type.type === 'TSTemplateLiteralType' ? type : type.literal;
    const [amount, unit] = types ?? expressions;
    const [before, after] = quasis.map((part: any) => part.value.raw);
    // Other forms, such as `${string}(${string})`, name no keyword and no unit.
    if (before === '' && amount.type === 'TSNumberKeyword' && quasis.length === (unit ? 3 : 2)) {
      if (!unit) out.suffixes.push(after);
      else if (unit.type === 'TSTypeReference') out.suffixes.push(...read(unit).keywords);
    }
  } else if (type.type !== 'TSNumberKeyword') out.open = true;
  return out;
}

/** What each property takes in CSS text. Not the colors, fonts and transforms, which take any text. */
const types = new Map<string, string[]>();
for (const member of members) {
  const type = member.typeAnnotation.typeAnnotation;
  const { keywords, suffixes, open } = read(type);
  if (!open && type.type !== 'TSNumberKeyword')
    types.set(member.key.name, [...keywords, ...suffixes.map((suffix) => `1${suffix}`)]);
}

/** Values that React takes and the types do not offer. */
const NOT_OFFERED = new Map([
  ['pointerEvents: box-none', 'React Native only; no stylesheet has it'],
  ['pointerEvents: box-only', 'React Native only; no stylesheet has it'],
]);

/** The values of `candidates` that the React check with the real CSS checker takes, by property. */
function accepted(candidates: (name: string) => (string | number)[], names = [...types.keys()]) {
  const pairs = names.flatMap((name) => candidates(name).map((value) => ({ name, value })));
  const asked: string[][] = pairs.map(() => []);
  const passed = pairs.map(({ name, value }, i) => {
    // A new host each time: the check remembers what a host took.
    globals.__bn = { lintInlineStyle: (css: string) => void asked[i]!.push(css) };
    try {
      validateStyleProperty(name, value);
      return true;
    } catch {
      return false;
    }
  });
  const input = asked.flatMap((list, i) => list.map((css) => ({ file: String(i), line: 1, css: `x { ${css} }` })));
  const found: { file: string }[] = JSON.parse(lintCss([], JSON.stringify(input)));
  for (const { file } of found) passed[Number(file)] = false;
  return pairs.filter((_, i) => passed[i]).map(({ name, value }) => `${name}: ${value}`);
}

/** Every word the CSS engine and the encoder know: the engine's source has each keyword and unit in quotes. */
const crates = join(import.meta.dirname, '../../../native/rust/crates/bake-css/src');
const words = new Set([
  ...Object.values(ENUM_TABLES).flatMap((table) => Object.keys(table as object)),
  ...globSync('**/*.rs', { cwd: crates }).flatMap((file) =>
    [...readFileSync(join(crates, file), 'utf8').matchAll(/"([a-z][a-z-]*)"/g)].map(([, word]) => word!),
  ),
]);

const entries = [...types].flatMap(([name, values]) => values.map((value) => `${name}: ${value}`));

/** React Native names that CSS does not have. */
const NOT_CSS = [
  ...['paddingHorizontal', 'paddingVertical', 'marginHorizontal', 'marginVertical'],
  ...['shadowColor', 'shadowOffset', 'shadowRadius', 'shadowOpacity', 'elevation'],
];

test('the types name every property of the CSS engine once, and nothing else but the React Native names', () => {
  const engine = styleProperties(features).map(styleObjectName);
  assert.ok(engine.length > 250 && engine.includes('boxShadow') && engine.includes('WebkitLineClamp'));
  assert.deepEqual(members.map((member) => member.key.name).sort(), [...engine, ...NOT_CSS].sort());
});

test('the generated files are up to date (pnpm support-list)', () => {
  assert.equal(source('./signal/bake-css-props.js'), stylePropertiesJs(features));
  assert.equal(
    source('./engine-style.d.ts'),
    engineStyleDts(features, source('./style.d.ts'), (input) => lintCss([], input)),
  );
});

test('the types take a number where the native checker does', () => {
  const numeric = (type: any): boolean =>
    type.type === 'TSNumberKeyword' ||
    (type.type === 'TSUnionType' && type.types.some(numeric)) ||
    (type.type === 'TSTypeReference' &&
      declared.get(type.typeName.name)?.type !== undefined &&
      numeric(declared.get(type.typeName.name)));
  const css = members.filter((member) => !NOT_CSS.includes(member.key.name));
  const typed = css.filter((member) => numeric(member.typeAnnotation.typeAnnotation)).map((member) => member.key.name);
  // An `order` takes whole numbers only, and the check does not ask about the number 1.
  const taken = accepted(
    (name) => (isUnitless(toCssPropName(name)) ? [1.5, '1'] : [1.5]),
    css.map((member) => member.key.name),
  );
  const names = new Set(taken.map((entry) => entry.slice(0, entry.indexOf(':'))));
  // The engine reads any word or number here, and only the words have a meaning.
  assert.ok(names.delete('colorScheme'));
  assert.deepEqual(typed.sort(), [...names].sort());
});

test('the native checker takes every keyword and unit of the types', () => {
  assert.ok(types.size > 50 && entries.includes('width: 1rem') && entries.includes('width: 1%'), entries.join('\n'));
  const taken = new Set(accepted((name) => types.get(name)!));
  assert.deepEqual(
    entries.filter((entry) => !taken.has(entry)),
    [],
  );
});

test('the types have every keyword and unit that the native checker takes', () => {
  assert.ok(words.size > 500 && words.has('flex-start') && words.has('rem'));
  const known = new Set(entries);
  const missing = accepted(() => [...words].flatMap((word) => (word.length < 5 ? [word, `1${word}`] : [word]))).filter(
    (entry) => !known.has(entry),
  );
  assert.deepEqual(missing.sort(), [...NOT_OFFERED.keys()].sort());
});

test('the native checker takes no border style but solid, none and hidden', () => {
  const styles = ['solid', 'none', 'hidden', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'];
  assert.deepEqual(
    accepted((name) => (name === 'borderStyle' ? styles : [])),
    ['borderStyle: solid', 'borderStyle: none', 'borderStyle: hidden'],
  );
});
