import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  appFolderProblem,
  desktopPluginFiles,
  greenfieldDesktopFiles,
  registrationFiles,
  parseModuleSpec,
} from '../src/index.ts';
import { MAC_CASES, WINDOWS_CASES } from './app-directories-cases.ts';

const spec = parseModuleSpec(
  `import type { NativeModule } from '@bake-native/core';
export interface Echo extends NativeModule { echo(text: string): string; }
`,
  'native/echo/Echo.native.ts',
);
const specs = new Map([[spec.name, spec]]);
const unit = (path: string) => ({
  name: 'echo',
  module: 'Echo',
  rust: 'echo',
  locked: true,
  files: [{ path, text: '' }],
  deps: null,
});
const mac = [unit('Echo.swift')];
const windows = [unit('echo.rs')];
const id = 'com.example.one';

describe('the folders of a desktop app', () => {
  test('every place that compiles a desktop module gets them, once, with the id of the app', () => {
    const app = (path: string) => [{ name: 'echo', module: 'Echo', locked: true, files: [{ path, text: '' }] }];
    const link = (target: string, path: string) =>
      registrationFiles(target, [], { app: app(path), specs, bakenative: '..', desktopHost: true, appId: id });
    const places: [string, string, { path: string; text: string }[], string?][] = [
      ['AppDirectories.swift', 'appID: String? = ', desktopPluginFiles('mac', mac, specs, [], undefined, id)],
      ['gpui/swift/AppDirectories.swift', 'appID: String? = ', greenfieldDesktopFiles('mac', mac, specs, id)],
      ['gpui/swift/AppDirectories.swift', 'appID: String? = ', link('mac', 'Echo.swift')],
      ['Sources/BakeNativeAppModules/App/AppDirectories.swift', 'appID: String? = ', link('mac', 'Echo.swift')],
      [
        'src/app_directories.rs',
        'APP_ID: Option<&str> = Some(',
        desktopPluginFiles('windows', windows, specs, [], undefined, id),
        'src/lib.rs',
      ],
      [
        'gpui/app_directories.rs',
        'APP_ID: Option<&str> = Some(',
        greenfieldDesktopFiles('windows', windows, specs, id),
        'gpui/registry.rs',
      ],
    ];
    for (const [path, start, files, root] of places) {
      const found = files.filter((f) => f.path === path);
      assert.equal(found.length, 1, path);
      assert.ok(found[0]!.text.includes(`${start}"${id}"`), path);
      const address = path
        .replace('AppDirectories.swift', 'BakeFileAddress.swift')
        .replace('app_directories', 'file_address');
      const beside = files.filter((f) => f.path === address);
      assert.equal(beside.length, 1, address);
      assert.match(
        beside[0]!.text,
        root ? /^pub fn file_address\(/m : /^#if os\(macOS\)\n[^]*\npublic enum BakeFileAddress /,
      );
      if (root)
        assert.match(
          files.find((f) => f.path === root)!.text,
          /^(pub )?mod app_directories;\n(pub )?mod file_address;$/m,
          root,
        );
    }
    assert.ok(
      !link('ios', 'Echo.swift').some((f) => /AppDirectories|BakeFileAddress/.test(f.path + f.text)),
      'iOS has a container, and the core',
    );
  });

  test('an app without desktop modules, or without an id, gets no id', () => {
    for (const target of ['mac', 'windows'] as const) {
      assert.deepEqual(desktopPluginFiles(target, [], specs, [], undefined, id), []);
      assert.ok(
        !greenfieldDesktopFiles(target, [], specs, id).some((f) =>
          /app_?directories|file_?address/i.test(f.path + f.text),
        ),
      );
    }
    assert.match(
      desktopPluginFiles('mac', mac, specs).find((f) => f.path === 'AppDirectories.swift')!.text,
      /appID: String\? = nil/,
    );
    assert.match(
      desktopPluginFiles('windows', windows, specs).find((f) => f.path === 'src/app_directories.rs')!.text,
      /= None;/,
    );
  });

  test('an id that is no folder name of its own is refused', () => {
    for (const bad of ['', '..', '.app', 'a/b', 'a\\b', 'com.example.', 'a"b', 'a b', 'C:x']) {
      for (const target of ['mac', 'windows'])
        assert.match(appFolderProblem(target, bad)!, /cannot name the app's folder/, bad);
      assert.throws(() => desktopPluginFiles('mac', mac, specs, [], undefined, bad), /cannot name/);
    }
    for (const device of ['con.example', 'NUL.app', 'com1.example', 'lpt9', 'aux.x.y', 'prn.x']) {
      assert.match(appFolderProblem('windows', device)!, /keeps ".+" for a device/, device);
      assert.equal(appFolderProblem('mac', device), null);
    }
    for (const good of [id, 'com.con.nul', 'console.app', 'com.my-app_2.x'])
      assert.equal(appFolderProblem('windows', good), null);
  });

  test('no two folders of the table are one, and only a sandboxed app has a folder of the user', () => {
    for (const { name, sandboxed, expected } of [...MAC_CASES, ...WINDOWS_CASES]) {
      const old = ['shared', 'oldKeyValues'];
      const own = Object.entries(expected).flatMap(([key, path]) => (old.includes(key) || path === null ? [] : [path]));
      assert.equal(new Set(own).size, own.length, name);
      if (!sandboxed) for (const path of own) assert.match(path, /com\.example\.one|no-id-42/, name);
    }
  });
});
