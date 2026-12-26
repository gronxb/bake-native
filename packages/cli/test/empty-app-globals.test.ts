// pnpm exec vitest run packages/cli/test/empty-app-globals.test.ts
//
// A bundle carries `fetch()` and the dialogs (dialogs.js) only when the app names one of their globals. BakeNative's own
// code must not name them, or every app pays for them.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { onTestFinished, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** What the native bundle of an app carries whose button runs `code`. */
async function carried(renderer: 'react' | 'octane', code: string): Promise<{ fetch: boolean; dialogs: boolean }> {
  const root = mkdtempSync(join(tmpdir(), 'bake-empty-app-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  const dependencies = { [`@bake-native/${renderer}`]: 'workspace:*', [renderer]: '*' };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'empty-app', type: 'module', dependencies }));
  const head = `import { Pressable, Text } from '@bake-native/${renderer}';\nconst run = () => { ${code} };\n`;
  const body = `<Pressable onPress={run}><Text>Run</Text></Pressable>`;
  if (renderer === 'react')
    writeFileSync(join(root, 'src/App.tsx'), `${head}export function App() {\n  return ${body};\n}\n`);
  else writeFileSync(join(root, 'src/App.tsrx'), `${head}export function App() @{\n  ${body}\n}\n`);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'mac', '--json'],
    { cwd: repo, maxBuffer: 32 * 1024 * 1024 },
  );
  const report = JSON.parse(stdout).targets.mac;
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  const { requires } = JSON.parse(readFileSync(join(root, 'dist/mac/manifest.json'), 'utf8'));
  return { fetch: report.webFetch, dialogs: requires.globals.includes('dialogs') };
}

for (const renderer of ['react', 'octane'] as const)
  test(`${renderer}: an app that names no global carries neither fetch() nor the dialogs`, async () => {
    const [empty, always, used] = await Promise.all([
      carried(renderer, ''),
      // Every bundle has these, so an app that names them carries nothing more.
      carried(
        renderer,
        `const { signal } = new AbortController();
         console.log(new URL('/a?b=1', 'https://example.com').href, new URLSearchParams('b=1').get('b'));
         console.log(signal instanceof AbortSignal, new DOMException('x', 'AbortError').name);`,
      ),
      carried(renderer, `fetch('https://example.com').then(() => alert('Done'));`),
    ]);
    assert.deepEqual(empty, { fetch: false, dialogs: false });
    assert.deepEqual(always, { fetch: false, dialogs: false });
    assert.deepEqual(used, { fetch: true, dialogs: true });
  }, 60_000);
