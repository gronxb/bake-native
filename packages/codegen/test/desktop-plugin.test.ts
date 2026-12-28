import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { desktopPluginFiles, parseModuleSpec } from '../src/index.ts';
import type { AppModuleUnit } from '../src/link/types.ts';

const SAMPLE_SPEC_TS = `
import { type NativeModule, type Unsubscribe } from '@bake-native/core';

export interface EchoRequest {
  text: string;
  count?: number;
}

export interface Echo extends NativeModule {
  readonly version: string;
  echo(req: EchoRequest): string;
  echoAsync(text: string): Promise<string>;
  onTick(listener: (n: number) => void): Unsubscribe;
}
`;

describe('desktopPluginFiles', () => {
  test('generates self-contained macOS Swift dynamic plugin files with zero CBakeNativeRust dependency', () => {
    const spec = parseModuleSpec(SAMPLE_SPEC_TS, 'native/echo/Echo.native.ts');
    const unit: AppModuleUnit = {
      name: 'echo',
      module: 'Echo',
      rust: 'echo',
      locked: true,
      files: [{ path: 'Echo.swift', text: 'final class EchoModule: EchoSpec { let version = "1.0" }' }],
      deps: null,
    };

    const files = desktopPluginFiles('mac', [unit], new Map([[spec.name, spec]]));
    const byPath = new Map(files.map((f) => [f.path, f.text]));

    assert.ok(byPath.has('BakeModuleSpec.swift'));
    assert.ok(byPath.has('BakePluginBridge.swift'));
    assert.ok(byPath.has('BakePluginEntry.swift'));
    assert.ok(byPath.has('EchoSpec.swift'));
    assert.ok(byPath.has('Echo_0.swift'));

    for (const [path, text] of byPath) {
      assert.doesNotMatch(text, /import CBakeNativeRust/, `${path} must not depend on CBakeNativeRust`);
    }

    const bridge = byPath.get('BakePluginBridge.swift')!;
    for (const sym of [
      'bake_desktop_plugin_abi_version',
      'bake_desktop_plugin_manifest',
      'bake_desktop_plugin_create',
      'bake_desktop_plugin_release',
      'bake_desktop_plugin_call',
      'bake_desktop_plugin_free_str',
    ]) {
      assert.match(bridge, new RegExp(`@_cdecl\\("${sym}"\\)`));
    }

    const entry = byPath.get('BakePluginEntry.swift')!;
    assert.match(entry, /case 0: return EchoModule\(\)/);
    const literal = entry.match(/let bakePluginManifestJSON: String = ("(?:\\.|[^"])*")/)?.[1];
    assert.ok(literal, 'expected Swift manifest string literal');
    const manifest = JSON.parse(JSON.parse(literal));
    assert.deepEqual(manifest, [
      {
        name: 'Echo',
        members: [
          { name: 'version', kind: 'constant' },
          { name: 'echo', kind: 'function' },
          { name: 'echoAsync', kind: 'asyncFunction' },
          { name: 'onTick', kind: 'event' },
        ],
      },
    ]);
  });

  test('generates standalone Windows Rust cdylib crate with zero bake-host-gpui or Hermes dependency', () => {
    const spec = parseModuleSpec(SAMPLE_SPEC_TS, 'native/echo/Echo.native.ts');
    const unit: AppModuleUnit = {
      name: 'echo',
      module: 'Echo',
      rust: 'echo',
      locked: true,
      files: [{ path: 'echo.rs', text: '#[derive(Default)] pub struct EchoModule;' }],
      deps: null,
    };

    const files = desktopPluginFiles(
      'windows',
      [unit],
      new Map([[spec.name, spec]]),
      [
        {
          name: 'winreg',
          version: '0.55',
          path: null,
          features: ['transactions'],
          license: 'MIT',
          licenseText: 'MIT',
        },
        {
          name: 'serde',
          version: '1.0.200',
          path: null,
          features: ['rc'],
          license: 'MIT',
          licenseText: 'MIT',
        },
      ],
    );
    const byPath = new Map(files.map((f) => [f.path, f.text]));

    assert.ok(byPath.has('Cargo.toml'));
    assert.ok(byPath.has('src/lib.rs'));
    assert.ok(byPath.has('src/modules.rs'));
    assert.ok(byPath.has('src/plugin_abi.rs'));
    assert.ok(byPath.has('src/echo_spec.rs'));
    assert.ok(byPath.has('src/app/echo/echo.rs'));

    const cargo = byPath.get('Cargo.toml')!;
    assert.match(cargo, /crate-type = \["cdylib"\]/);
    assert.match(cargo, /serde = \{ version = "1", features = \["derive", "rc"\] \}/);
    assert.match(cargo, /serde_json = "1"/);
    assert.match(cargo, /winreg = \{ version = "=0\.55", features = \["transactions"\] \}/);
    assert.doesNotMatch(cargo, /bake-host-gpui|bake-jsi|gpui|hermes|__BAKENATIVE__/);

    const specRs = byPath.get('src/echo_spec.rs')!;
    assert.match(specRs, /#\[serde\(default, skip_serializing_if = "Option::is_none"\)\]/);

    assert.match(specRs, /#\[cfg\(test\)\]\s+pub\(crate\) fn echo_module\(module: impl EchoSpec\) -> PluginModule/);
    const modules = byPath.get('src/modules.rs')!;
    assert.match(modules, /#\[cfg\(test\)\]\s+impl PluginModule/);
    assert.match(modules, /pub fn invoke\(/);
    assert.match(modules, /pub fn invoke_async\(/);

    const abi = byPath.get('src/plugin_abi.rs')!;
    assert.match(abi, /fn decode_bake_bytes/);
    assert.match(abi, /fn worker_pool/);
    for (const sym of [
      'bake_desktop_plugin_abi_version',
      'bake_desktop_plugin_manifest',
      'bake_desktop_plugin_create',
      'bake_desktop_plugin_release',
      'bake_desktop_plugin_call',
      'bake_desktop_plugin_free_str',
    ]) {
      assert.match(abi, new RegExp(`pub extern "C" fn ${sym}`));
    }

    const libRs = byPath.get('src/lib.rs')!;
    assert.match(libRs, /extern crate self as bake_runtime;/);
    assert.match(libRs, /0 => Some\(echo_spec::definition\(echo::EchoModule::default\(\)\)\)/);
  });

  test('returns empty array when no modules are supplied', () => {
    assert.deepEqual(desktopPluginFiles('mac', [], new Map()), []);
    assert.deepEqual(desktopPluginFiles('windows', [], new Map()), []);
  });
});
