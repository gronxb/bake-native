// Where a macOS app looks for its folders when a test starts it with a home folder of its own. The paths come from
// Foundation, which reads the environment once, at the start of a process, so a program of its own prints them.
//
// Only on a hosted runner: the program is compiled here, and nobody starts such a program on a person's Mac.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { desktopPluginFiles, parseModuleSpec } from '../src/index.ts';

const hosted = process.platform === 'darwin' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
const id = 'com.example.home';

const PROGRAM = `import Foundation
let own = AppDirectories.current
let files = FileManager.default
func system(_ folder: FileManager.SearchPathDirectory) -> String { files.urls(for: folder, in: .userDomainMask)[0].path }
let paths: [String: String] = [
  "documents": own.documents.path, "cache": own.cache.path, "temporary": own.temporary.path,
  "databases": own.databases.path, "sharedDatabases": own.sharedDatabases?.path ?? "none",
  "documentDirectory": system(.documentDirectory), "applicationSupportDirectory": system(.applicationSupportDirectory),
  "cachesDirectory": system(.cachesDirectory), "temporaryDirectory": files.temporaryDirectory.path,
]
print(String(data: try JSONSerialization.data(withJSONObject: paths), encoding: .utf8)!)
`;

test.runIf(hosted)(
  'CFFIXED_USER_HOME moves every folder of a macOS app but the temporary one',
  () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'bake-home-')));
    try {
      const [home, tmp] = [join(root, 'home'), join(root, 'tmp')];
      for (const folder of [home, tmp]) mkdirSync(folder);
      const spec = parseModuleSpec(
        "import type { NativeModule } from '@bake-native/core';\nexport interface Echo extends NativeModule { echo(text: string): string; }\n",
        'native/echo/Echo.native.ts',
      );
      const echo = {
        name: 'echo',
        module: 'Echo',
        rust: 'echo',
        locked: true,
        files: [{ path: 'Echo.swift', text: '' }],
        deps: null,
      };
      const files = desktopPluginFiles('mac', [echo], new Map([[spec.name, spec]]), [], undefined, id);
      writeFileSync(join(root, 'AppDirectories.swift'), files.find((f) => f.path === 'AppDirectories.swift')!.text);
      writeFileSync(join(root, 'main.swift'), PROGRAM);
      const program = join(root, 'program');
      execFileSync('xcrun', ['swiftc', join(root, 'AppDirectories.swift'), join(root, 'main.swift'), '-o', program]);

      const { BAKE_DEV_SERVER: _, CFFIXED_USER_HOME: __, ...outer } = process.env;
      // macOS links /var to /private/var. Foundation writes the short form, realpath the long one.
      const ask = (env: NodeJS.ProcessEnv): Record<string, string> =>
        JSON.parse(execFileSync(program, { encoding: 'utf8', env: { ...outer, ...env } }), (_key, value) =>
          typeof value === 'string' ? value.replace(/^\/var\//, '/private/var/') : value,
        );
      const moved = ask({ HOME: home, CFFIXED_USER_HOME: home, TMPDIR: tmp });
      const onlyHome = ask({ HOME: home, TMPDIR: tmp });
      console.log('MOVED', JSON.stringify(moved).replaceAll(root, '<root>'));
      console.log('ONLY HOME', JSON.stringify(onlyHome).replaceAll(root, '<root>'));

      const support = join(home, 'Library/Application Support');
      const { temporary, temporaryDirectory, ...folders } = moved;
      assert.deepEqual(folders, {
        documents: join(support, id, 'Documents'),
        cache: join(home, 'Library/Caches', id),
        databases: join(support, id, 'sqlite'),
        sharedDatabases: join(support, 'bakenative-sqlite'),
        documentDirectory: join(home, 'Documents'),
        applicationSupportDirectory: support,
        cachesDirectory: join(home, 'Library/Caches'),
      });
      // Foundation asks the system for the user's folder. TMPDIR says nothing to it.
      const user = realpathSync(execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim());
      assert.equal(realpathSync(temporaryDirectory!), user);
      assert.equal(temporary, join(temporaryDirectory!, id));
      assert.deepEqual(readdirSync(home), [], 'only to ask for the folders makes none');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  120_000,
);
