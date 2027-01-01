// A view of `native/<name>` on screen needs its permission, like a call that names its method.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addModules } from '@bake-native/codegen';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const SHOWN = {
  'src/App.tsx': `import { CameraView } from '../native/camera-view';
export default function App() {
  return <CameraView style={{ flex: 1 }} />;
}
`,
};
const NOT_SHOWN = {
  'src/App.tsx': `import { Text } from '@bake-native/react';
export default function App() {
  return <Text>Hello</Text>;
}
`,
};
const OCTANE = {
  'src/App.tsrx': `import { CameraView } from '../native/camera-view/index.tsrx';
export default function App() @{
  <CameraView style={{ flex: 1 }} />
}
`,
};

/** An app with `camera-view` installed. Each build gets its own: parallel builds of one app write the same files. */
async function app(files: Record<string, string>, permissions: string, targets = `['ios', 'android']`) {
  const renderer = 'src/App.tsrx' in files ? 'octane' : 'react';
  const root = mkdtempSync(join(tmpdir(), 'bake-shown-view-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'shown-view', private: true, type: 'module' }),
    'bake.config.ts': `export default { renderer: '${renderer}', targets: ${targets}, permissions: ${permissions} };\n`,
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
  await addModules(['camera-view'], { root, targets: ['ios', 'android'], registry: join(repo, 'registry/r') });
  return root;
}

function bake(command: 'build' | 'check', root: string, target: string): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const cli = join(repo, 'packages/cli/dist/bake.js');
    const child = spawn(process.execPath, [cli, command, '--root', root, '--target', target]);
    let out = '';
    child.stdout.on('data', (data) => (out += data));
    child.stderr.on('data', (data) => (out += data));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function requiredBy(files: Record<string, string>, permissions: string, target: string) {
  const root = await app(files, permissions);
  const { code, out } = await bake('build', root, target);
  assert.equal(code, 0, out);
  return JSON.parse(readFileSync(join(root, 'dist', target, 'manifest.json'), 'utf8')).requires.permissions ?? [];
}

test.each(['ios', 'android'])('%s: a build stops when a view on screen has no permission', async (target) => {
  const [missing, refused] = await Promise.all(
    ['{}', '{ camera: false }'].map(async (permissions) => bake('check', await app(SHOWN, permissions), target)),
  );
  assert.equal(missing!.code, 1, missing!.out);
  assert.match(missing!.out, new RegExp(`permission "camera" is required by the ${target} bundle`));
  assert.equal(refused!.code, 1, refused!.out);
  assert.match(refused!.out, /src\/App\.tsx:3 shows the view CameraView, .*`camera: false`/);
});

test('a permission that the config refuses for one target counts for the other one only', async () => {
  const targets = `['ios', { target: 'android', permissions: { camera: false } }]`;
  const [ios, android] = await Promise.all(
    ['ios', 'android'].map(async (target) =>
      bake('check', await app(SHOWN, `{ camera: 'Scan a receipt.' }`, targets), target),
    ),
  );
  assert.equal(ios!.code, 0, ios!.out);
  assert.equal(android!.code, 1, android!.out);
  assert.match(android!.out, /src\/App\.tsx:3 shows the view CameraView, .*`camera: false`/);
});

test('the same holds for Octane', async () => {
  const { code, out } = await bake('check', await app(OCTANE, '{ camera: false }'), 'android');
  assert.equal(code, 1, out);
  assert.match(out, /src\/App\.tsrx:3 shows the view CameraView/);
});

test.each(['ios', 'android'])('%s: the manifest requires the permission of a view on screen only', async (target) => {
  const [shown, notShown] = await Promise.all([
    requiredBy(SHOWN, `{ camera: 'Scan a receipt.' }`, target),
    requiredBy(NOT_SHOWN, '{ camera: false }', target),
  ]);
  assert.deepEqual([shown, notShown], [['camera'], []]);
});
