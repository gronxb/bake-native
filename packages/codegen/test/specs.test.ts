import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import {
  ModuleSpecError,
  appModuleFiles,
  appModuleSpecs,
  calledSpecs,
  dtsMembers,
  generateSpecs,
  kotlinSpec,
  moduleSchema,
  parseModuleSpec,
  readDoc,
  rustFieldType,
  rustId,
  rustSpec,
  rustTrait,
  snake,
  specFiles,
  specImportProblem,
  specSnake,
  specsSchema,
  swiftBakeNativeImports,
  swiftSpec,
  tsType,
  upperCamel,
  webSpec,
} from '../src/index.ts';

const SAMPLE_SPEC = `
import type { Int, NativeModule, Unsubscribe } from '@bake-native/core';
import { NativeModuleRegistry } from '@bake-native/core';

export type Mode = 'fast' | 'slow-motion';

export interface Item {
  id: Int;
  label?: string;
}

export type Outcome = { type: 'ok'; item: Item } | { type: 'empty' };

/**
 * Sample demo module.
 * @permission camera
 */
export interface Demo extends NativeModule {
  readonly apiLevel: Int;
  compute(mode: Mode, count?: Int): Outcome;
  load(id: string): Promise<Item | null>;
  onUpdate(listener: (item: Item) => void): Unsubscribe;
}

export const Demo = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Demo>('Demo');
`;

describe('module specs', () => {
  test('parses enums, records, tagged unions, members, and permissions', () => {
    const spec = parseModuleSpec(SAMPLE_SPEC, 'Demo.native.ts');
    assert.equal(spec.name, 'Demo');
    assert.deepEqual(spec.permissions, ['camera']);
    assert.equal(spec.enums.length, 1);
    assert.equal(spec.records.length, 1);
    assert.equal(spec.unions.length, 1);
    assert.equal(spec.members.length, 4);
    assert.equal(tsType(spec, { t: 'enum', name: 'Mode' }), "'fast' | 'slow-motion'");
    assert.equal(tsType(spec, { t: 'record', name: 'Item' }), '{ id: number; label?: string | null }');

    const schema = moduleSchema(spec);
    assert.equal(schema.name, 'Demo');
    assert.equal(specsSchema([spec]).version, 1);
    assert.match(dtsMembers(spec), /readonly apiLevel: number;/);
    assert.match(dtsMembers(spec), /load\(id: string\): Promise<\{ id: number; label\?: string \| null \} \| null>;/);
  });

  test('generates Swift, Kotlin, Rust, and Web glue deterministically', () => {
    const spec = parseModuleSpec(SAMPLE_SPEC, 'Demo.native.ts');
    const files = specFiles(spec, { langs: ['swift', 'kotlin', 'rust', 'web'] });
    assert.deepEqual(
      files.map((f) => f.path),
      ['DemoSpec.swift', 'DemoSpec.kt', 'demo_spec.rs', 'DemoSpec.js'],
    );
    assert.match(swiftSpec(spec), /public protocol DemoSpec: BakeNativeModule/);
    assert.match(kotlinSpec(spec, 'com.example'), /abstract class DemoSpec : BakeNativeSpecModule\("Demo"\)/);
    assert.match(rustSpec(spec), /pub trait DemoSpec: Send \+ Sync \+ 'static/);
    assert.match(webSpec(spec), /webSpec\("Demo", \{/);
  });

  test('kotlinSpec qualifies record and union fields inside buildMap so MutableMap.size cannot shadow them', () => {
    const spec = parseModuleSpec(
      `import type { Int, NativeModule } from '@bake-native/core';
import { NativeModuleRegistry } from '@bake-native/core';

export interface FileMeta {
  uri: string;
  size?: Int;
  keys: string[];
}

export type Entry = { kind: 'file'; size: Int } | { kind: 'empty' };

export interface Box extends NativeModule {
  info(): FileMeta;
  entry(): Entry;
}

export const Box = NativeModuleRegistry.getEnforcing<Box>('Box');`,
      'Box.native.ts',
    );
    const kt = kotlinSpec(spec, 'com.example');
    assert.match(kt, /this@FileMeta\.size\?\.let \{ put\("size", it\.toDouble\(\)\) \}/);
    assert.match(kt, /put\("keys", this@FileMeta\.keys\.map/);
    assert.match(kt, /put\("size", this@File\.size\.toDouble\(\)\)/);
  });

  test('nullIfMissing only accepts names of nullable constants', () => {
    const parse = (option: string) =>
      parseModuleSpec(
        `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Info extends NativeModule { readonly sdk: number | null; readonly release: string; read(): number | null; }
export const Info = NativeModuleRegistry.getEnforcing<Info>('Info', { nullIfMissing: ${option} });`,
        'Info.native.ts',
      );
    assert.deepEqual(parse("['sdk']").nullIfMissing, ['sdk']);
    for (const bad of ["'sdk'", '[42]', "['missing']", "['release']", "['read']"]) {
      assert.throws(() => parse(bad), /nullIfMissing/);
    }
  });

  test('validates unsupported: noop and rejects invalid specs fail-closed', () => {
    const noopOk = parseModuleSpec(
      `import type { NativeModule } from '@bake-native/core';
import { NativeModuleRegistry } from '@bake-native/core';
export interface Buzz extends NativeModule { tap(): void; }
export const Buzz = NativeModuleRegistry.getEnforcing<Buzz>('Buzz', { unsupported: 'noop' });`,
      'Buzz.native.ts',
    );
    assert.equal(noopOk.unsupported, 'noop');

    assert.throws(
      () =>
        parseModuleSpec(
          `import type { NativeModule } from '@bake-native/core';
import { NativeModuleRegistry } from '@bake-native/core';
export interface Bad extends NativeModule { read(): Promise<string>; }
export const Bad = NativeModuleRegistry.getEnforcing<Bad>('Bad', { unsupported: 'noop' });`,
          'Bad.native.ts',
        ),
      (err: unknown) => err instanceof ModuleSpecError && /unsupported: 'noop'/.test(err.message),
    );

    assert.throws(
      () => parseModuleSpec(`export interface Wrong extends NativeModule {}`, 'Other.native.ts'),
      /the file is Wrong\.native\.ts/,
    );
  });

  test('calledSpecs and appModuleFiles emit host registrations and reject missing specs', () => {
    const spec = parseModuleSpec(SAMPLE_SPEC, 'Demo.native.ts');
    const specs = new Map([['Demo', spec]]);
    const called = calledSpecs(specs, { required: ['Demo', 'Platform'], optional: [] });
    assert.equal(called.length, 1);
    assert.equal(called[0]!.optional, false);

    assert.throws(
      () => calledSpecs(specs, { required: ['MissingMod'] }),
      /native\.MissingMod: the app calls this module and there is no spec for it/,
    );

    const apple = appModuleFiles('apple', 'ios', called);
    assert.ok(apple.some((f) => f.path === 'BakeNativeBundleModules.swift'));
    assert.ok(apple.some((f) => f.path === 'Sources/BakeNativeAppModules/Specs/DemoSpec.swift'));

    const android = appModuleFiles('android', 'android', called);
    assert.ok(android.some((f) => f.path.endsWith('BakeNativeBundleModules.kt')));

    const win = appModuleFiles('windows', 'windows', called);
    assert.ok(win.some((f) => f.path === 'bundle_modules.rs'));
    assert.ok(win.some((f) => f.path === 'demo_spec.rs'));
  });

  test('helpers: snake, upperCamel, specSnake, readDoc, specImportProblem, swift & rust helpers', () => {
    assert.equal(snake('AppInfo'), 'app_info');
    assert.equal(specSnake('AppInfo'), 'app_info');
    assert.equal(upperCamel('slow-motion'), 'SlowMotion');

    const doc = readDoc(`*\n * Summary line.\n * @permission camera\n * @throws NOT_FOUND\n `);
    assert.equal(doc.text, 'Summary line.');
    assert.deepEqual(doc.tags, [
      { tag: 'permission', text: 'camera' },
      { tag: 'throws', text: 'NOT_FOUND' },
    ]);

    assert.equal(specImportProblem('@bake-native/core'), undefined);
    assert.match(specImportProblem(/* bake-legacy-name */ 'octapus-js/native') ?? '', /@bake-native\/core/);
    assert.match(specImportProblem('other-pkg') ?? '', /@bake-native\/core/);

    assert.match(swiftBakeNativeImports(['BakeNativeKit']), /#if canImport\(BakeNativeApple\)/);
    assert.match(swiftBakeNativeImports(['BakeNativeKit']), /#elseif canImport\(BakeNativeKit\)/);
    assert.equal(rustId('type'), 'r#type');
    assert.equal(rustId('normalName'), 'normalName');
    assert.equal(rustFieldType({ name: 'id', type: { t: 'int' }, optional: false, doc: '' }), 'i64');
    assert.equal(
      rustFieldType({ name: 'label', type: { t: 'nullable', of: { t: 'string' } }, optional: true, doc: '' }),
      'Option<String>',
    );
    assert.equal(rustFieldType({ name: 'extra', type: { t: 'unknown' }, optional: true, doc: '' }), 'OptionalAny');

    const spec = parseModuleSpec(SAMPLE_SPEC, 'Demo.native.ts');
    assert.match(rustTrait(spec), /pub trait DemoSpec: Send \+ Sync \+ 'static/);
  });

  test('generateSpecs and appModuleSpecs discover, write, and check specs on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bake-codegen-specs-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const modDir = join(dir, 'native/demo');
    mkdirSync(modDir, { recursive: true });
    const specPath = join(modDir, 'Demo.native.ts');
    writeFileSync(specPath, SAMPLE_SPEC);

    const discovered = appModuleSpecs(dir);
    assert.deepEqual([...discovered.keys()], ['Demo']);

    const out = join(dir, 'generated');
    const first = generateSpecs([specPath], { out, langs: ['swift', 'web'] });
    assert.equal(first.written.length, 2);
    assert.equal(first.stale.length, 0);
    assert.equal(existsSync(join(out, 'DemoSpec.swift')), true);

    const checkClean = generateSpecs([specPath], { out, langs: ['swift', 'web'], check: true });
    assert.deepEqual(checkClean.stale, []);

    writeFileSync(join(out, 'DemoSpec.swift'), '// stale\n');
    const checkStale = generateSpecs([specPath], { out, langs: ['swift', 'web'], check: true });
    assert.equal(checkStale.stale.length, 1);
    assert.match(readFileSync(join(out, 'DemoSpec.swift'), 'utf8'), /stale/);
  });
});
