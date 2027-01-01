#!/usr/bin/env node
// What the specs of native modules generate and a test reads, so it is checked in. Nothing else is: `bake build`
// generates the glue of an app's modules.
//   node tools/native-specs.ts           regenerate
//   node tools/native-specs.ts --check   fail when a checked-in file is stale (pnpm check)
// docs/design/native-module-specs.md
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSpecs, parseModuleSpec, specsSchema } from '../packages/codegen/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const spec = (name, file) => join(repo, 'registry/modules', name, file);

/** [spec, { out, langs, swiftImports?, kotlinPackage?, rustCrate? }] */
export const TARGETS: [string, Record<string, any>][] = [
  // The generator's golden, run by packages/core/src/native-args.test.ts with the rejected calls of
  // tests/native-specs/argument-errors.json.
  [join(repo, 'tests/native-specs/Probe.native.ts'), { out: 'tests/native-specs/generated', langs: ['web'] }],
  // The registry modules' web glue, for their web implementations in a browser (tests/e2e/system-modules).
  ...['clipboard', 'linking', 'share'].map((name): [string, Record<string, any>] => [
    spec(name, `${name[0].toUpperCase()}${name.slice(1)}.native.ts`),
    { out: 'tests/e2e/system-modules/generated', langs: ['web'] },
  ]),
];

// The spec template of `bake native new`, rendered for a module named Example.
const template = readFileSync(join(repo, 'packages/cli/templates/module/__NAME__.native.ts'), 'utf8')
  .replaceAll('__NAME__', 'Example')
  .replaceAll('__KEBAB__', 'example')
  .replaceAll('__SNAKE__', 'example')
  // Line ends are not content: with core.autocrlf the template (so the rendering) has CRLF.
  .replace(/\r\n/g, '\n');

/** JSON as the hosts write native-modules.json (Foundation's prettyPrinted + sortedKeys). */
export function foundationPretty(v, ind = '') {
  if (v === null) return 'null';
  if (typeof v === 'string') return JSON.stringify(v).replaceAll('/', '\\/');
  if (typeof v !== 'object') return String(v);
  const inner = ind + '  ';
  if (Array.isArray(v))
    return v.length ? `[\n${v.map((x) => inner + foundationPretty(x, inner)).join(',\n')}\n${ind}]` : `[\n\n${ind}]`;
  const keys = Object.keys(v).sort();
  return keys.length
    ? `{\n${keys.map((k) => `${inner}${JSON.stringify(k)} : ${foundationPretty(v[k], inner)}`).join(',\n')}\n${ind}}`
    : `{\n\n${ind}}`;
}

/** The checked-in files that are written here and not by the generator: [path, text]. */
const probe = 'tests/native-specs/Probe.native.ts';
const FILES = [
  [
    'tests/native-specs/Probe.schema.json',
    foundationPretty(specsSchema([parseModuleSpec(readFileSync(join(repo, probe), 'utf8'), 'Probe.native.ts')])) + '\n',
  ],
  ['tests/native-specs/Example.native.ts', template],
];

const stale = [];
for (const [path, text] of FILES) {
  const file = join(repo, path);
  if (existsSync(file) && readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === text) continue;
  if (check) {
    stale.push(relative(process.cwd(), file));
    continue;
  }
  writeFileSync(file, text);
  console.log(`✓ ${relative(process.cwd(), file)}`);
}
for (const [file, o] of TARGETS) {
  const r = generateSpecs([file], { ...o, out: join(repo, o.out), check });
  stale.push(...r.stale);
  for (const w of r.written) console.log(`✓ ${w}`);
}
if (stale.length) {
  console.error(`generated module glue is stale (run node tools/native-specs.ts):\n  ${stale.join('\n  ')}`);
  process.exit(1);
}
