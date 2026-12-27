// Rust owns Signal's numeric ABI. Swift imports bake_core.h through CBakeNativeRust.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const core = new URL('native/rust/crates/bake-core/src/', root);
const rust = (file: string) => readFileSync(new URL(file, core), 'utf8');
const styles = rust('style_keys.rs');
const tags = rust('tags.rs');
const manifest = 'tools/signal-schema.abi.json';
const header = 'native/rust/crates/bake-core/include/bake_core.h';
const kotlin = 'native/android/bakenative/src/main/kotlin/com/bakenative/BakeSignalSchema.kt';

function table(source: string, kind: string, name: string) {
  const body = source.match(new RegExp(`pub enum ${kind}\\s*\\{([^}]+)\\}`))?.[1];
  const array = source.match(new RegExp(`pub const ${name}_C:.*?=\\s*&\\[([^;]+)\\];`))?.[1];
  if (!body || !array) throw new Error(`Missing ${kind} or ${name}_C`);
  const ids = [...body.matchAll(/^\s*(\w+)\s*=\s*(\d+),/gm)];
  const names = [...array.matchAll(/c"(\w+)"/g)].map((m) => m[1]);
  if (!ids.length || ids.length !== names.length) throw new Error(`${kind} and ${name}_C have different lengths`);
  if (new Set(names).size !== names.length) throw new Error(`Duplicate ${name}_C entry would shadow an existing ID`);
  for (const [i, [, variant, id]] of ids.entries()) {
    if (Number(id) !== i || variant.toLowerCase() !== names[i].toLowerCase())
      throw new Error(`${kind}::${variant} = ${id} does not match ${name}_C[${i}] = ${names[i]}`);
  }
  return names;
}

const source = [styles, tags, rust('custom_view.rs'), rust('a11y.rs')].join('\n');
const constants = new Map<string, string>();
const values: Record<string, number> = {};
for (const [, name, expr] of source.matchAll(
  /^pub const (STYLE_SCHEMA_VERSION|KIND_TABLE_VERSION|UNIT_\w+|HANDLER_\w+|HOST_\w+|VIEW_KIND_\w+|CUSTOM_TYPE_\w+|BAKE_A11Y_\w+|LIST_ASKS_FOR_ITEMS|LIST_(?:NEWS|GOAL)_\w+): \w+ = (.+);/gm,
)) {
  if (name === 'UNIT_MAX') continue;
  const key = name.replace(/^BAKE_/, '');
  const bit = expr.match(/^1 << (\d+)$/);
  if (!bit && !/^(-?\d+|0x[\da-f]+)$/.test(expr)) throw new Error(`Unsupported value for ${name}: ${expr}`);
  if (name !== 'CUSTOM_TYPE_FIRST_USER') constants.set(key, expr);
  values[key] = bit ? 2 ** Number(bit[1]) : Number(expr);
}

// The frame reader range-checks units and decodes each handler and accessibility flag independently.
const maxUnit = styles.match(/^pub const UNIT_MAX: u8 = (UNIT_\w+);/m)?.[1];
for (const prefix of ['UNIT_', 'HANDLER_', 'VIEW_KIND_', 'CUSTOM_TYPE_', 'A11Y_']) {
  const ids = new Map<number, string>();
  for (const [name, id] of Object.entries(values)) {
    if (!name.startsWith(prefix)) continue;
    if (ids.has(id)) throw new Error(`${name} collides with ${ids.get(id)} at ${id}`);
    if ((prefix === 'HANDLER_' || prefix === 'A11Y_') && (!id || (id & (id - 1)) !== 0))
      throw new Error(`${name} must use a single bit`);
    if (prefix === 'HANDLER_' && id > 0xffffff)
      throw new Error(`${name} does not fit the 24 handler bits of a .baked row`);
    ids.set(id, name);
  }
  if (prefix === 'UNIT_' && (!maxUnit || values[maxUnit] !== Math.max(...ids.keys())))
    throw new Error('UNIT_MAX must name the largest unit ID');
}

const abi = {
  constants: values,
  Tag: table(tags, 'Tag', 'TAG_NAMES'),
  StyleKey: table(styles, 'StyleKey', 'STYLE_KEY_NAMES'),
};
// Compare before writing anything. New IDs may append, but changing a published meaning
// requires an explicit review of the checked-in manifest and the corresponding version.
const pinned: typeof abi = JSON.parse(readFileSync(new URL(manifest, root), 'utf8'));
for (const [name, value] of Object.entries(pinned.constants)) {
  if (values[name] !== value)
    throw new Error(`Review the ${name} baseline in ${manifest}: ${value} -> ${values[name]}`);
}
for (const [kind, version] of [
  ['Tag', 'KIND_TABLE_VERSION'],
  ['StyleKey', 'STYLE_SCHEMA_VERSION'],
] as const) {
  for (const [id, released] of pinned[kind].entries()) {
    if (abi[kind][id] !== released)
      throw new Error(`Bump ${version}: ${kind} ID ${id} was ${released}, now ${abi[kind][id] ?? 'removed'}`);
  }
}

const generated = '// Generated from bake-core by node tools/signal-schema.ts. Do not edit.';
const jsTable = (name: string, names: string[]) =>
  `export const ${name} = [\n${names.map((n) => `  '${n}',`).join('\n')}\n];`;
const js =
  [
    generated,
    [...constants]
      .filter(([name]) => /_VERSION$|^(UNIT|HANDLER|LIST_ASKS|LIST_NEWS)_/.test(name))
      .map(([name, expr]) => `export const ${name} = ${expr};`)
      .join('\n'),
    jsTable('TAG_NAMES', abi.Tag),
    jsTable('STYLE_KEY_NAMES', abi.StyleKey),
  ].join('\n\n') + '\n';
const kt =
  [
    generated,
    'package com.bakenative',
    '',
    ...[...constants]
      .filter(([name]) => !/_VERSION$|^UNIT_/.test(name))
      .map(([name, expr]) => `internal const val ${name} = ${expr.replace('<<', 'shl')}`),
  ].join('\n') + '\n';

// Keep the reviewed public macro names, order, padding and documentation in the header.
const macros = new Map([...constants].filter(([name]) => !name.endsWith('_VERSION')));
const c = readFileSync(new URL(header, root), 'utf8').replace(
  /^(#define BAKE_((?:VIEW_KIND|CUSTOM_TYPE|UNIT|HANDLER|HOST|A11Y|LIST_ASKS|LIST_NEWS|LIST_GOAL)_\w+)[ \t]+).*$/gm,
  (_, prefix, name) => {
    const expr = macros.get(name);
    if (!expr) throw new Error(`Unknown or duplicate BAKE_${name} in ${header}`);
    macros.delete(name);
    if (expr.startsWith('-')) return prefix + `(${expr})`;
    return prefix + (expr.includes('<<') ? `(${expr.replace('1 <<', '1u <<')})` : `${expr}u`);
  },
);
if (macros.size) throw new Error(`Missing public macros in ${header}: ${[...macros.keys()].join(', ')}`);

function emit(path: string, content: string) {
  const file = new URL(path, root);
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return;
  if (process.argv.includes('--check'))
    throw new Error(`Stale Signal schema in ${path}. Run node tools/signal-schema.ts`);
  writeFileSync(file, content);
}
emit('packages/core/src/signal/schema.js', js);
emit(header, c);
emit(kotlin, kt);
emit(manifest, JSON.stringify(abi, null, 2) + '\n');
