// The build says what the running app would: the desktop hosts have no WebView or CameraView.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addModules } from '@bake-native/codegen';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

function app(renderer: 'react' | 'octane', files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-builtin-views-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'builtin-views', private: true, type: 'module' }),
    'bake.config.ts': `export default { renderer: '${renderer}', targets: ['ios', 'android', 'mac', 'windows'] };\n`,
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  for (const dep of [`@bake-native/${renderer}`, '@bake-native/core', renderer, 'vite']) {
    mkdirSync(dirname(join(root, 'node_modules', dep)), { recursive: true });
    symlinkSync(join(repo, 'node_modules', dep), join(root, 'node_modules', dep), 'junction');
  }
  return root;
}

function check(root: string, target: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const args = [join(repo, 'packages/cli/dist/bake.js'), 'check', '--root', root, '--target', target, '--json'];
    const child = spawn(process.execPath, args);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', () => {
      try {
        const result = JSON.parse(out).targets[target];
        const errors: any[] = result.errors ?? [];
        if (!result.ok && !errors.length) reject(new Error(out + err));
        else resolve(errors.map((e) => `${e.id}@${e.loc?.file ?? e.file}:${e.loc?.line ?? e.line} ${e.message}`));
      } catch {
        reject(new Error(out + err));
      }
    });
  });
}

const missing = (file: string, line: number, target: string) =>
  new RegExp(`^view-web-view@${file}:${line} WebView is not available on ${target}: `);

for (const [renderer, file, source] of [
  ['react', 'src/App.tsx', `export default function App() {\n  return <WebView uri="https://example.com" />;\n}\n`],
  ['octane', 'src/App.tsrx', `export default function App() @{\n  <WebView uri="https://example.com" />\n}\n`],
] as const) {
  test(`${renderer}: WebView fails the build on the desktop targets only`, async () => {
    // One folder per build: parallel builds of one app write the same .bake files.
    const files = { [file]: `import { WebView } from '@bake-native/${renderer}';\n${source}` };
    const [mac, windows, ios, android] = await Promise.all(
      ['mac', 'windows', 'ios', 'android'].map((target) => check(app(renderer, files), target)),
    );
    assert.equal(mac.length, 1, mac.join('\n'));
    assert.match(mac[0], missing(file, 3, 'mac'));
    assert.equal(windows.length, 1, windows.join('\n'));
    assert.match(windows[0], missing(file, 3, 'windows'));
    assert.deepEqual([...ios, ...android], []);
  });
}

test('a guarded use and an unused import build on Windows, the registry module fails there', async () => {
  const guarded = app('react', {
    'src/App.tsx': `import { Text, WebView } from '@bake-native/react';
export default function App() {
  if (import.meta.env.BAKE_TARGET === 'mac' || import.meta.env.BAKE_TARGET === 'windows') return <Text>Open</Text>;
  return <WebView uri="https://example.com" />;
}
`,
  });
  const registry = app('react', {
    'src/App.tsx': `import { WebView } from '../native/web-view';
export default function App() {
  return <WebView uri="https://example.com" />;
}
`,
  });
  await addModules(['web-view'], { root: registry, targets: ['ios'], registry: join(repo, 'registry/r') });
  const [clean, reported] = await Promise.all([check(guarded, 'windows'), check(registry, 'windows')]);
  assert.deepEqual(clean, []);
  assert.equal(reported.length, 1, reported.join('\n'));
  assert.match(reported[0], missing('src/App.tsx', 3, 'windows'));
});
