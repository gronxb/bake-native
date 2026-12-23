import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import {
  composeSourceMaps,
  createSymbolicationContext,
  debugIdFooter,
  decodeFullMappings,
  deterministicDebugId,
  emitProductionSymbols,
  encodeFullMappings,
  formatSymbolicatedText,
  normalizeSourceMap,
  shiftSourceMap,
  symbolicateCrash,
  verifySymbolsDir,
  type FullSegment,
  type SourceMapV3,
} from '../src/symbolication/index.ts';
import { defaultHermesc } from '../src/toolchain.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const bakeCli = join(repo, 'packages/cli/dist/bake.js');

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('VLQ encode/decode roundtrips 4-field and 5-field segments with negative deltas and empty lines', () => {
  const original: FullSegment[][] = [
    [
      [0, 0, 0, 0],
      [12, 0, 4, 8, 0],
      [25, 1, 2, 3, 2],
    ],
    [],
    [
      [4, 0, 10, 0, 1],
      [18, 0, 9, 14],
    ],
  ];
  const encoded = encodeFullMappings(original);
  const decoded = decodeFullMappings(encoded);
  assert.deepEqual(decoded, original);
  assert.throws(() => decodeFullMappings('!invalid!'), /Invalid Base64 VLQ/);
});

test('shiftSourceMap shifts line 0 columns and prepends empty lines for intl bootstrap', () => {
  const base: SourceMapV3 = {
    version: 3,
    sources: ['src/App.tsx'],
    names: ['boom'],
    mappings: encodeFullMappings([
      [
        [0, 0, 2, 4, 0],
        [10, 0, 2, 14],
      ],
      [[2, 0, 3, 0]],
    ]),
  };
  const shifted = shiftSourceMap(base, 2, 20);
  const decoded = decodeFullMappings(shifted.mappings);
  assert.equal(decoded.length, 4);
  assert.deepEqual(decoded[0], []);
  assert.deepEqual(decoded[1], []);
  assert.deepEqual(decoded[2], [
    [20, 0, 2, 4, 0],
    [30, 0, 2, 14],
  ]);
  assert.deepEqual(decoded[3], [[2, 0, 3, 0]]);
});

test('deterministicDebugId emits valid RFC 4122 UUID v4 values reproducibly', () => {
  const a = deterministicDebugId('ios:app.hbc:96:console.log(1)');
  const b = deterministicDebugId('ios:app.hbc:96:console.log(1)');
  const c = deterministicDebugId('android:app.hbc:96:console.log(1)');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(debugIdFooter(a).includes(`//# debugId=${a}`));
  assert.ok(debugIdFooter(a).includes('globalThis._debugIds'));
});

test('composeSourceMaps chains TS/TSX -> JS -> Hermes .hbc and preserves offsets, names, sourcesContent and debugId', () => {
  const tsxSource = [
    'export function formatPrice(n: number) {',
    '  if (!Number.isFinite(n)) {',
    '    throw new Error("Invalid price");',
    '  }',
    '  return "$" + n.toFixed(2);',
    '}',
  ].join('\n');

  // Stage 1: src/price.tsx -> app.js
  const jsMap: SourceMapV3 = {
    version: 3,
    file: 'app.js',
    sources: ['src/price.tsx'],
    sourcesContent: [tsxSource],
    names: ['formatPrice'],
    mappings: encodeFullMappings([
      [[0, 0, 0, 16, 0]], // JS line 0 -> price.tsx:1:17 (formatPrice)
      [[4, 0, 2, 4]], // JS line 1, col 4 -> price.tsx:3:5 (throw new Error...)
    ]),
  };

  // Stage 2: app.js -> app.hbc (Hermes bytecode virtual offsets on line 0)
  const hbcMap: SourceMapV3 = {
    version: 3,
    sources: ['app.js'],
    mappings: encodeFullMappings([
      [
        [10, 0, 0, 0], // bytecode offset 10 -> JS line 0, col 0
        [42, 0, 1, 4], // bytecode offset 42 -> JS line 1, col 4
      ],
    ]),
    x_hermes_function_offsets: { '0': [0, 10, 36] },
  };

  const debugId = deterministicDebugId('test-compose');
  const composed = composeSourceMaps(jsMap, hbcMap, { file: 'app.hbc', debugId });

  assert.equal(composed.version, 3);
  assert.equal(composed.file, 'app.hbc');
  assert.equal(composed.debugId, debugId);
  assert.deepEqual(composed.sources, ['src/price.tsx']);
  assert.deepEqual(composed.sourcesContent, [tsxSource]);
  assert.deepEqual(composed.names, ['formatPrice']);
  assert.deepEqual(composed.x_hermes_function_offsets, { '0': [0, 10, 36] });

  const ctx = createSymbolicationContext([{ id: 'app.hbc', map: composed, sourceUrl: 'app.js' }]);

  // 1. Hermes `address at app.hbc:1:<virtualOffset>` format
  const trace = [
    'Error: Invalid price',
    '    at anonymous (address at app.hbc:1:42)',
    '    at caller (address at app.hbc:1:10)',
  ].join('\n');
  const result = symbolicateCrash(trace, ctx);
  assert.equal(result.symbolicatedCount, 2);
  assert.equal(result.frames[0].file, 'src/price.tsx');
  assert.equal(result.frames[0].line, 3);
  assert.equal(result.frames[0].column, 5);
  assert.equal(result.frames[0].isApp, true);
  assert.equal(result.frames[1].file, 'src/price.tsx');
  assert.equal(result.frames[1].line, 1);
  assert.equal(result.frames[1].column, 17);
  assert.equal(result.frames[1].functionName, 'caller');
  assert.equal(result.debugIds[0], debugId);
  assert.ok(result.codeFrame);
  assert.equal(result.codeFrame.line, 3);
  assert.ok(result.codeFrame.lines.some((l) => l.highlight && l.text.includes('throw new Error("Invalid price")')));

  const text = formatSymbolicatedText(result);
  assert.match(text, /Error: Invalid price/);
  assert.match(text, /src\/price\.tsx:3:5/);
  assert.match(text, /throw new Error\("Invalid price"\)/);

  // 2. Sentry-style stripped `app.hbc:1:<virtualOffset>` format (without `address at`)
  const strippedVirtual = symbolicateCrash('Error: Invalid price\n    at anonymous (app.hbc:1:42)', ctx);
  assert.equal(strippedVirtual.frames[0].file, 'src/price.tsx');
  assert.equal(strippedVirtual.frames[0].line, 3);

  // 3. Hermes 3-number `<segment>:<funcIdx>:<byteOffset>` format (including funcIdx 0 and 2)
  const hermes3Func0 = symbolicateCrash('Error: Invalid price\n    at anonymous (app.hbc:0:0:10)', ctx);
  assert.equal(hermes3Func0.frames[0].file, 'src/price.tsx');
  assert.equal(hermes3Func0.frames[0].line, 1);

  const hermes3Func2 = symbolicateCrash('Error: Invalid price\n    at anonymous (app.hbc:0:2:6)', ctx);
  assert.equal(hermes3Func2.frames[0].file, 'src/price.tsx');
  assert.equal(hermes3Func2.frames[0].line, 3);

  // 4. Hermes 2-number function-index + local byte offset format (`app.hbc:2:6` where func 2 starts at 36 -> 42)
  const fnIdxResult = symbolicateCrash('Error: Invalid price\n    at anonymous (app.hbc:2:6)', ctx);
  assert.equal(fnIdxResult.frames[0].file, 'src/price.tsx');
  assert.equal(fnIdxResult.frames[0].line, 3);
});

test('composeSourceMaps does not snap prepended wrapper offsets before firstLineColShift onto user source line 1', () => {
  const shiftedJs = shiftSourceMap(
    {
      version: 3,
      sources: ['src/App.tsx'],
      sourcesContent: ['export function App() { return null; }\n'],
      mappings: encodeFullMappings([[[0, 0, 0, 0]]]),
    },
    0,
    100,
  );
  const hbcMap: SourceMapV3 = {
    version: 3,
    sources: ['app.js'],
    mappings: encodeFullMappings([
      [
        [10, 0, 0, 20], // Inside wrapper prefix (col 20 < 100): must NOT map to App.tsx
        [50, 0, 0, 100], // At user code start (col 100): maps to App.tsx:1:1
      ],
    ]),
  };
  const composed = composeSourceMaps(shiftedJs, hbcMap, { file: 'app.hbc' });
  const decoded = decodeFullMappings(composed.mappings);
  assert.equal(decoded[0].length, 1);
  assert.equal(decoded[0][0][0], 50);
});

test('symbolicateCrash resolves multi-chunk resumable bundles and web maps by filename or debugId', () => {
  const mainDebugId = deterministicDebugId('chunk-main');
  const settingsDebugId = deterministicDebugId('chunk-settings');

  const mainMap: SourceMapV3 = {
    version: 3,
    file: 'chunks/app-main-a1b2c3d4.hbc',
    sources: ['src/App.tsx'],
    sourcesContent: ['export function App() {\n  return openSettings();\n}\n'],
    names: ['App'],
    mappings: encodeFullMappings([[[120, 0, 1, 9, 0]]]),
    debugId: mainDebugId,
    x_hermes_function_offsets: { '0': [0, 100] },
  };
  const settingsMap: SourceMapV3 = {
    version: 3,
    file: 'chunks/settings-deadbeef.hbc',
    sources: ['src/screens/Settings.tsx'],
    sourcesContent: ['export function Settings() {\n  throw new TypeError("missing key");\n}\n'],
    names: ['Settings'],
    mappings: encodeFullMappings([[[64, 0, 1, 2, 0]]]),
    debugId: settingsDebugId,
    x_hermes_function_offsets: { '0': [0, 50] },
  };

  const ctx = createSymbolicationContext([
    { id: 'chunks/app-main-a1b2c3d4.hbc', map: mainMap, sourceUrl: 'chunks/app-main.js' },
    { id: 'chunks/settings-deadbeef.hbc', map: settingsMap, sourceUrl: 'chunks/settings.js' },
  ]);

  const crash = [
    'TypeError: missing key',
    '    at anonymous (address at chunks/settings.js:1:64)',
    '    at anonymous (address at chunks/app-main-a1b2c3d4.hbc:1:120)',
  ].join('\n');

  const res = symbolicateCrash(crash, ctx);
  assert.equal(res.symbolicatedCount, 2);
  assert.equal(res.frames[0].file, 'src/screens/Settings.tsx');
  assert.equal(res.frames[0].line, 2);
  assert.equal(res.frames[0].functionName, 'Settings');
  assert.equal(res.frames[1].file, 'src/App.tsx');
  assert.equal(res.frames[1].line, 2);
  assert.equal(res.frames[1].functionName, 'App');
  assert.deepEqual(res.debugIds.sort(), [mainDebugId, settingsDebugId].sort());

  // Debug ID override resolves unknown filenames without hijacking already-matched sibling chunks,
  // and throws when an explicit unknown debugId is passed.
  const byId = symbolicateCrash(
    'Error: x\n    at anonymous (address at unknown.hbc:1:64)\n    at anonymous (address at chunks/app-main-a1b2c3d4.hbc:1:120)',
    ctx,
    { debugId: settingsDebugId },
  );
  assert.equal(byId.frames[0].file, 'src/screens/Settings.tsx');
  assert.equal(byId.frames[1].file, 'src/App.tsx');
  assert.throws(
    () =>
      symbolicateCrash('Error: x\n    at anonymous (address at app.hbc:1:1)', ctx, {
        debugId: '00000000-0000-4000-8000-000000000000',
      }),
    /Debug ID .* not found/,
  );
});

test('normalizeSourceMap honors sourceRoot and verifySymbolsDir blocks path traversal', () => {
  const root = makeTempDir('bake-sym-norm-');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/App.tsx'), 'export const x = 1;\n');
  const mapDir = join(root, 'dist');
  const raw: SourceMapV3 = {
    version: 3,
    sourceRoot: '../src',
    sources: ['App.tsx'],
    mappings: encodeFullMappings([[[0, 0, 0, 0]]]),
  };
  const normalized = normalizeSourceMap(raw, { root, mapDir, file: 'app.js' });
  assert.deepEqual(normalized.sources, ['src/App.tsx']);
  assert.deepEqual(normalized.sourcesContent, ['export const x = 1;\n']);

  const symDir = join(root, 'dist/symbols/ios');
  mkdirSync(symDir, { recursive: true });
  writeFileSync(
    join(symDir, 'symbols.json'),
    JSON.stringify({
      version: 1,
      target: 'ios',
      renderer: 'react',
      hbcIdentity: '0123456789abcdef',
      hermesBytecode: 96,
      bundles: {
        'app.hbc': {
          map: '../../../etc/passwd',
          debugId: deterministicDebugId('traversal'),
          sha256: '00',
          sourceUrl: 'app.js',
          sources: 1,
          hasHermesOffsets: true,
        },
      },
    }),
  );
  const report = verifySymbolsDir(symDir);
  assert.equal(report.ok, false);
  assert.match(report.issues[0].message, /escapes symbols directory/);
});

test('emitProductionSymbols removes raw .hbc.map from bundleDir and verifySymbolsDir catches tampering', () => {
  const root = makeTempDir('bake-sym-emit-');
  const bundleDir = join(root, 'dist/ios');
  const symbolsDir = join(root, 'dist/symbols/ios');
  mkdirSync(bundleDir, { recursive: true });
  writeFileSync(join(bundleDir, 'app.hbc'), Buffer.from('fake-hbc-bytes'));
  const rawHbcMap: SourceMapV3 = {
    version: 3,
    sources: ['app.js'],
    mappings: encodeFullMappings([[[16, 0, 0, 0]]]),
    x_hermes_function_offsets: { '0': [0] },
  };
  writeFileSync(join(bundleDir, 'app.hbc.map'), JSON.stringify(rawHbcMap));

  const debugId = deterministicDebugId('emit-test');
  const hbcSha = 'c94417a26f73e4d2e94cb73a131f7fffa7e11f57be87cf7e4120c7f99e4b4579';
  const manifest = emitProductionSymbols({
    root,
    target: 'ios',
    renderer: 'react',
    bundleDir,
    symbolsDir,
    hbcIdentity: '0123456789abcdef',
    hermesBytecode: 96,
    bundles: [
      {
        hbcRel: 'app.hbc',
        sourceUrl: 'app.js',
        hbcSha256: hbcSha,
        debugId,
        jsMap: {
          version: 3,
          sources: ['src/App.tsx'],
          sourcesContent: ['export function App() { throw new Error("x"); }\n'],
          mappings: encodeFullMappings([[[0, 0, 0, 0]]]),
        },
        jsMapDir: root,
      },
    ],
  });

  // Raw .hbc.map must be deleted from shipped bundleDir!
  assert.equal(existsSync(join(bundleDir, 'app.hbc.map')), false);
  assert.equal(existsSync(join(symbolsDir, 'app.hbc.map')), true);
  assert.equal(existsSync(join(symbolsDir, 'symbols.json')), true);
  assert.equal(manifest.bundles['app.hbc'].debugId, debugId);

  // Verification without bundleDir passes; with mismatched SHA it flags stale symbols.
  const withoutBundle = verifySymbolsDir(symbolsDir);
  assert.equal(withoutBundle.ok, true);
  const withStaleBundle = verifySymbolsDir(symbolsDir, bundleDir);
  assert.equal(withStaleBundle.ok, false);
  assert.match(withStaleBundle.issues[0].message, /SHA-256 mismatch/);
});

test('end-to-end: bake build emits isolated dist/symbols and bake symbolicate verifies & resolves real hermesc maps', () => {
  const hermesc = defaultHermesc();
  if (!hermesc) return;

  const root = makeTempDir('bake-sym-e2e-');
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'bake.config.ts'),
    `import { defineConfig } from 'bake-native';\nexport default defineConfig({ targets: ['mac'] });\n`,
  );
  writeFileSync(
    join(root, 'src/crash.ts'),
    [
      'export function explodeCrash(code: number): string {',
      '  if (code < 0) {',
      '    throw new Error("negative code: " + code);',
      '  }',
      '  return String(code);',
      '}',
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    [
      `import { explodeCrash } from './crash';`,
      'export default function App() {',
      '  return <bake-container onClick={() => explodeCrash(-1)}>Run</bake-container>;',
      '}',
    ].join('\n') + '\n',
  );

  const buildRun = spawnSync(
    process.execPath,
    [bakeCli, 'build', '--root', root, '--target', 'mac', '--hermesc', hermesc, '--json'],
    { encoding: 'utf8', cwd: repo, maxBuffer: 32 * 1024 * 1024 },
  );
  assert.equal(buildRun.status, 0, `bake build failed:\n${buildRun.stdout}\n${buildRun.stderr}`);

  const buildReport = JSON.parse(buildRun.stdout);
  const mac = buildReport.targets.mac;
  assert.equal(mac.ok, true);
  assert.ok(mac.symbols, 'expected symbols dir in build report');
  assert.ok(mac.debugIds?.['app.hbc'], 'expected debugId for app.hbc');

  // Ensure ZERO .map files leaked into dist/mac or manifest.json#files!
  const shippedFiles = readdirSync(join(root, 'dist/mac'));
  assert.equal(
    shippedFiles.some((f) => f.endsWith('.map')),
    false,
    `leaked map in dist/mac: ${shippedFiles.join(', ')}`,
  );
  const manifest = JSON.parse(readFileSync(join(root, 'dist/mac/manifest.json'), 'utf8'));
  assert.equal(
    Object.keys(manifest.files).some((f) => f.endsWith('.map')),
    false,
  );

  // Verify symbols via CLI `--verify`
  const verifyRun = spawnSync(
    process.execPath,
    [bakeCli, 'symbolicate', '--verify', '--target', 'mac', '--root', root, '--json'],
    { encoding: 'utf8', cwd: repo },
  );
  assert.equal(verifyRun.status, 0, verifyRun.stderr || verifyRun.stdout);
  const verifyJson = JSON.parse(verifyRun.stdout);
  assert.equal(verifyJson.ok, true);
  assert.ok(verifyJson.checkedBundles >= 1);

  // Inspect symbols via CLI `--info`
  const infoRun = spawnSync(
    process.execPath,
    [bakeCli, 'symbolicate', '--info', '--target', 'mac', '--root', root, '--json'],
    { encoding: 'utf8', cwd: repo },
  );
  assert.equal(infoRun.status, 0, infoRun.stderr);
  const infoJson = JSON.parse(infoRun.stdout);
  assert.equal(infoJson.bundles[0].debugId, mac.debugIds['app.hbc']);
  assert.equal(infoJson.bundles[0].hasHermesOffsets, true);

  // Pick a real bytecode offset mapped to `src/crash.ts` from the composed symbols (resumable puts app code in chunks/app-main-*.hbc.map).
  const symbolsManifest = JSON.parse(readFileSync(join(root, 'dist/symbols/mac/symbols.json'), 'utf8'));
  const bundleKeys = Object.keys(symbolsManifest.bundles);
  let targetBundleKey = '';
  let targetMap: SourceMapV3 | null = null;
  let crashIdx = -1;
  for (const key of bundleKeys) {
    const m = JSON.parse(
      readFileSync(join(root, 'dist/symbols/mac', symbolsManifest.bundles[key].map), 'utf8'),
    ) as SourceMapV3;
    const idx = m.sources.findIndex((s) => s.endsWith('src/crash.ts'));
    if (idx >= 0) {
      targetBundleKey = key;
      targetMap = m;
      crashIdx = idx;
      break;
    }
  }
  assert.ok(targetMap && crashIdx >= 0, `expected src/crash.ts in composed symbols for ${bundleKeys.join(', ')}`);
  const decoded = decodeFullMappings(targetMap.mappings);
  const seg = decoded[0]?.find((s) => s[1] === crashIdx && s[2] === 2); // 0-based line 2 -> line 3 (`throw new Error`)
  assert.ok(seg, 'expected bytecode mapping pointing to throw line in src/crash.ts');

  const rawTrace = `Error: negative code: -1\n    at explodeCrash (address at ${targetBundleKey}:1:${seg[0]})`;
  const symRun = spawnSync(
    process.execPath,
    [bakeCli, 'symbolicate', '--target', 'mac', '--root', root, '--stack', rawTrace, '--json'],
    { encoding: 'utf8', cwd: repo },
  );
  assert.equal(symRun.status, 0, symRun.stderr);
  const symJson = JSON.parse(symRun.stdout);
  assert.equal(symJson.symbolicatedCount, 1);
  assert.equal(symJson.frames[0].file, 'src/crash.ts');
  assert.equal(symJson.frames[0].line, 3);
  assert.equal(symJson.frames[0].debugId, mac.debugIds[targetBundleKey]);
  assert.ok(symJson.codeFrame?.lines.some((l: any) => l.highlight && l.text.includes('negative code')));

  // Verify `--no-sourcemap` skips symbol emission cleanly.
  rmSync(join(root, 'dist'), { recursive: true, force: true });
  const noMapRun = spawnSync(
    process.execPath,
    [bakeCli, 'build', '--root', root, '--target', 'mac', '--hermesc', hermesc, '--no-sourcemap', '--json'],
    { encoding: 'utf8', cwd: repo, maxBuffer: 32 * 1024 * 1024 },
  );
  assert.equal(noMapRun.status, 0, noMapRun.stderr);
  assert.equal(existsSync(join(root, 'dist/symbols/mac')), false);
});

function webCrashApp(sourcemap?: boolean | 'hidden'): string {
  const root = makeTempDir('bake-sym-web-');
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'), { recursive: true });
  const option = sourcemap === undefined ? '' : `, sourcemap: ${JSON.stringify(sourcemap)}`;
  writeFileSync(
    join(root, 'bake.config.ts'),
    `import { defineConfig } from 'bake-native';\nexport default defineConfig({ targets: ['web']${option} });\n`,
  );
  writeFileSync(
    join(root, 'src/crash.ts'),
    [
      'export function explodeCrash(code: number): string {',
      '  if (code < 0) {',
      '    throw new Error("negative code: " + code);',
      '  }',
      '  return String(code);',
      '}',
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    [
      `import { Pressable } from '@bake-native/react';`,
      `import { explodeCrash } from './crash';`,
      'export default function App() {',
      '  return <Pressable onPress={() => explodeCrash(-1)}>Run</Pressable>;',
      '}',
    ].join('\n') + '\n',
  );
  return root;
}

function buildWeb(root: string, ...flags: string[]) {
  const run = spawnSync(process.execPath, [bakeCli, 'build', '--root', root, '--target', 'web', ...flags], {
    encoding: 'utf8',
    cwd: repo,
    maxBuffer: 32 * 1024 * 1024,
  });
  assert.equal(run.status, 0, `bake build --target web failed:\n${run.stdout}\n${run.stderr}`);
  const assets = join(root, 'dist/web/assets');
  return { assets, files: readdirSync(assets) };
}

test.each([
  ['the default', undefined, []],
  ["sourcemap: 'hidden'", 'hidden', []],
  ['sourcemap: true', true, []],
  ['--sourcemap', undefined, ['--sourcemap']],
] as const)(
  'bake build --target web with %s writes hidden .js.map files that bake symbolicate resolves to src',
  (_label, sourcemap, flags) => {
    const root = webCrashApp(sourcemap);
    const { assets, files } = buildWeb(root, ...flags);
    const scripts = files.filter((f) => f.endsWith('.js'));
    assert.ok(scripts.length > 0, `no scripts in dist/web/assets: ${files.join(', ')}`);
    for (const script of scripts) {
      assert.ok(files.includes(`${script}.map`), `missing ${script}.map in dist/web/assets: ${files.join(', ')}`);
      // Hidden: the shipped JS does not point at its map.
      assert.doesNotMatch(readFileSync(join(assets, script), 'utf8'), /sourceMappingURL/);
    }

    // A minified production frame for the `throw` in src/crash.ts.
    let frame = '';
    for (const script of scripts) {
      const map = JSON.parse(readFileSync(join(assets, `${script}.map`), 'utf8')) as SourceMapV3;
      const idx = map.sources.findIndex((s) => s.endsWith('src/crash.ts'));
      if (idx < 0) continue;
      const decoded = decodeFullMappings(map.mappings);
      for (let line = 0; line < decoded.length && !frame; line++) {
        const seg = decoded[line]?.find((s) => s[1] === idx && s[2] === 2);
        if (seg) frame = `assets/${script}:${line + 1}:${seg[0] + 1}`;
      }
      if (frame) break;
    }
    assert.ok(frame, 'expected a mapping to the throw line of src/crash.ts');

    const symRun = spawnSync(
      process.execPath,
      [
        bakeCli,
        'symbolicate',
        '--target',
        'web',
        '--root',
        root,
        '--stack',
        `Error: negative code: -1\n    at Yn (https://example.com/${frame})`,
        '--json',
      ],
      { encoding: 'utf8', cwd: repo },
    );
    assert.equal(symRun.status, 0, symRun.stderr || symRun.stdout);
    const symJson = JSON.parse(symRun.stdout);
    assert.equal(symJson.symbolicatedCount, 1);
    assert.equal(symJson.frames[0].file, 'src/crash.ts');
    assert.equal(symJson.frames[0].line, 3);
  },
);

test.each([
  ['sourcemap: false', false, []],
  ['--no-sourcemap', undefined, ['--no-sourcemap']],
] as const)('bake build --target web with %s writes no .map files', (_label, sourcemap, flags) => {
  const root = webCrashApp(sourcemap);
  const { files } = buildWeb(root, ...flags);
  assert.ok(files.some((f) => f.endsWith('.js')));
  assert.deepEqual(
    files.filter((f) => f.endsWith('.map')),
    [],
  );
});
