#!/usr/bin/env node
// x64 MSVC developer shell, Cargo, pnpm hermes, FormatJS source and extracted SDK of the same tag.
// node tools/build-hermes/intl/formatjs-smoke.ts <formatjs-checkout> <formatjs-hermes-intl-sdk>
// Only the upstream JSI adapter and headers come from the SDK. Build the data-free Rust
// PluralRules crate locally so no Android, Apple or Linux binary runs on Windows.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseAst } from 'vite';
import { resolveTag } from '../../../packages/core/src/signal/style-keys.js';
import {
  buildResumableQrlBootShell,
  extractOctaneResumablePlan,
  intlBootstrap,
  intlInstaller,
  sdkVersion,
  version,
} from '../../../packages/compiler/src/index.ts';
import { LAZY_CHUNK_RUNTIME } from '../../../packages/cli/src/native-chunks.ts';

if (process.argv.length !== 4) throw new Error('Expected the FormatJS checkout and extracted SDK paths');
const source = resolve(process.argv[2]);
const sdk = resolve(process.argv[3]);
for (const dir of [sdk, join(source, 'native/hermes')]) {
  assert.equal(readFileSync(join(dir, 'version.txt'), 'utf8').trim(), sdkVersion);
}
const hermes = resolve(
  process.env.BAKE_HERMES_ARTIFACTS ?? join(import.meta.dirname, '../../../native/hermes/artifacts'),
  'windows/x64',
);
const work = mkdtempSync(join(tmpdir(), 'bake-intl-'));
const options = {
  cwd: work,
  env: { ...process.env, PATH: hermes + ';' + process.env.PATH, CARGO_TARGET_DIR: join(work, 'target') },
};

// Minimal v1 pack fixtures. The same native host will run apps with different locale lists.
const plan = { version, locales: ['ko', 'en'], apis: ['PluralRules'] };
const packs = plan.locales.map((locale) => ({
  kind: 'PluralRules',
  locale,
  tags: [locale],
  json: JSON.stringify({
    formatVersion: 1,
    locale,
    cardinal: locale === 'en' ? { one: 'i = 1 and v = 0' } : {},
    ordinal: {},
  }),
}));

try {
  const crate = join(source, 'crates/intl_pluralrules');
  writeFileSync(
    join(work, 'Cargo.toml'),
    `
[package]
name = "pluralproof"
version = "0.1.0"
edition = "2024"
[dependencies]
formatjs_intl_pluralrules = { path = ${JSON.stringify(crate)}, default-features = false }
[lib]
path = "lib.rs"
crate-type = ["staticlib"]
[profile.release]
opt-level = "s"
lto = "thin"
codegen-units = 1
`,
  );
  writeFileSync(join(work, 'lib.rs'), 'pub use formatjs_intl_pluralrules::ffi::*;\n');
  execFileSync('cargo', ['build', '--release'], { ...options, stdio: 'inherit' });
  writeFileSync(join(work, 'install.cpp'), intlInstaller({ ...plan, sdk, packs }, { msvc: true }));
  execFileSync(
    'cl.exe',
    [
      '/nologo',
      '/std:c++17',
      '/MD',
      '/EHs',
      '/utf-8',
      '/O2',
      '/DNOMINMAX',
      '/I' + work,
      '/I' + join(hermes, 'include'),
      '/I' + join(sdk, 'include'),
      join(import.meta.dirname, 'formatjs-smoke.cpp'),
      join(sdk, 'src/pluralrules.cpp'),
      '/link',
      '/LIBPATH:' + hermes,
      '/LIBPATH:' + join(hermes, 'lib'),
      'jsi.lib',
      'hermesvm.lib',
      'target/release/pluralproof.lib',
      'bcrypt.lib',
      'advapi32.lib',
      'ntdll.lib',
      'ws2_32.lib',
      'userenv.lib',
      'kernel32.lib',
      'synchronization.lib',
    ],
    { ...options, stdio: 'inherit' },
  );

  function compile(js: string) {
    writeFileSync(join(work, 'probe.js'), js);
    execFileSync(
      join(hermes, 'hermesc.exe'),
      ['-O', '-Xes6-block-scoping', '-emit-binary', '-out', 'probe.hbc', 'probe.js'],
      options,
    );
    return statSync(join(work, 'probe.hbc')).size;
  }

  function probe(name: string, js: string) {
    const bytes = compile(js);
    const actual = JSON.parse(execFileSync(join(work, 'formatjs-smoke.exe'), [name], { ...options, encoding: 'utf8' }));
    console.log(name, JSON.stringify(actual), bytes, 'HBC bytes');
    return actual;
  }

  const retry = probe(
    'retry',
    `
const events = [];
globalThis.traceInstall = ([name]) => {
  events.push(name);
  if (events.length === 1) { Intl[name] = function Partial(){}; throw new Error('bad pack'); }
};
${intlBootstrap({ ...plan, apis: ['PluralRules', 'Locale', 'ListFormat'] })}
Intl.Locale = 'overridden';
try { Intl.PluralRules; } catch (e) { events.push('retry'); }
const P = Intl.PluralRules;
globalThis.__bakeAppLocale = {tag:'en'};
events.push(new P().select(1));
globalThis.__bnIntlLocale = 'en-GB';
events.push(new P().select(1), new P('ko').select(1), P.prototype.constructor === P,
  P === Intl.PluralRules, Intl.Locale, typeof Object.getOwnPropertyDescriptor(Intl, 'ListFormat').get);
JSON.stringify(events);`,
  );
  assert.deepEqual(retry, [
    'PluralRules',
    'retry',
    'PluralRules',
    // The app's language is not the default of Intl; the system's is, with its region.
    'other',
    'one',
    'other',
    true,
    true,
    'overridden',
    'function',
  ]);

  // An update may name an API that this binary does not hold. It is absent, and the APIs beside it work.
  const absent = probe(
    'absent',
    `${intlBootstrap({ ...plan, apis: ['PluralRules', 'ListFormat'] })}
JSON.stringify([typeof Intl.ListFormat, 'ListFormat' in Intl, new Intl.PluralRules('en').select(1)]);`,
  );
  assert.deepEqual(absent, ['undefined', false, 'one']);
  for (const other of [{ locales: ['fr'] }, { version: '0' }]) {
    const refused = probe(
      'refused',
      `${intlBootstrap({ ...plan, ...other })}
let said = 'nothing'; try { typeof Intl.PluralRules; } catch (e) { said = String(e); }
JSON.stringify(said);`,
    );
    assert.match(refused, /Rebuild the host for/);
  }

  for (const locales of [[], ['ko'], ['en'], ['ko', 'en'], ['en', 'ko']]) {
    const actual = probe(
      locales.join(',') || 'empty',
      `const original = Intl.NumberFormat;
${locales.length ? intlBootstrap({ ...plan, locales }) : ''}
const P = Intl.PluralRules;
const supported = P.supportedLocalesOf(['en','ko','de']);
JSON.stringify([supported, supported.map(l => new P(l).select(1)),
  supported.length ? new P().select(1) : null, original === Intl.NumberFormat]);`,
    );
    const expected = [...locales].sort();
    const select = (tag: string) => new Intl.PluralRules(tag).select(1);
    assert.deepEqual(actual, [expected, expected.map(select), locales.length ? select(locales[0]) : null, true]);
  }

  // Exercise the real bytecode shell, extracted handler and JSI installer.
  // Only the baked button and synchronous chunk source are simulated here.
  const qrl = extractOctaneResumablePlan(
    `
    const p = universalPlan('native', {kind:'host',type:'button',bindings:[['onClick',0]],children:[{kind:'slot',slot:1}]});
    const App = defineUniversalComponent('App', () => {
      const [n, setN] = useState('Idle');
      return universalValue(p, [() => setN(new Intl.PluralRules('en').select(1)), n]);
    });`,
    parseAst,
    { children: [{ kind: resolveTag('button'), handlers: 1, children: [], text: 'Idle' }] },
  );
  assert(qrl);
  const shell = buildResumableQrlBootShell(LAZY_CHUNK_RUNTIME, qrl, {
    [qrl.chunk.logicalId]: qrl.chunk.hbcRel,
    'app-main': 'chunks/app-main-abcdef02.hbc',
    feature: 'chunks/feature-abcdef03.hbc',
  });
  const baseline = compile(shell);
  const withIntl = compile(intlBootstrap(plan) + shell);
  console.log('resumable shell HBC bytes', { baseline, withIntl });
  assert(withIntl < 4096);
  const trace = probe(
    'resumable',
    `
const events = [];
globalThis.traceInstall = (apis) => events.push(apis.join(','));
globalThis.__bn = {
  hasBakedTree: () => true, bakedNodeIndex: () => 0, bakedNode: () => 1,
  commit() {}, text(node, value) { events.push(value); },
  evalChunk(id) { events.push(id);
    ${qrl.chunk.code}
  }
};
${intlBootstrap(plan)}
${shell}
events.push('booted');
globalThis.__bnDispatch(1,'press');
globalThis.__bnDispatch(1,'press');
JSON.stringify(events);`,
  );
  assert.deepEqual(trace, ['booted', qrl.chunk.hbcRel, 'PluralRules', 'one']);
} finally {
  rmSync(work, { recursive: true, force: true });
}
