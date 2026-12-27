// `structuredClone()` names `Blob` and `File` only in a bundle that carries them. What `bake dev` sends must agree.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { createTempProject, mountVm } from './dev-bundle.ts';

/** What the development bundle of an app logs that runs `code` when it renders. */
async function logged(code: string): Promise<string[]> {
  const { root } = createTempProject({
    'src/App.tsx': `import { Text } from '@bake-native/react';\nexport function App() {\n  ${code}\n  return <Text>Hi</Text>;\n}\n`,
    'package.json': JSON.stringify({ name: 'files-app', type: 'module', dependencies: { '@bake-native/react': '*' } }),
  });
  const out = join(root, '.bake/dev/1');
  const opts = {
    command: 'dev',
    root,
    out,
    targets: ['ios'],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    bake: false,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
  };
  const { report, opts: more, gen, tools } = await preflight(opts);
  assert.equal(report.ok, true, JSON.stringify(report));
  const { js, css } = await buildNativeSources({ ...opts, ...more, out, hmr: {} }, gen, 'ios', tools);
  const { logs } = mountVm(js, css);
  await expect.poll(() => logs.some((line) => line.startsWith('copy'))).toBe(true);
  return logs;
}

test('a development bundle copies a File, and other values too in an app that names no File', async () => {
  const [files, others] = await Promise.all([
    logged(`const file = structuredClone(new File(['abc'], 'a.txt', { type: 'text/plain', lastModified: 5 }));
console.log('copy', file instanceof File, file.name, file.size, file.type, file.lastModified);`),
    logged(`console.log('copy', structuredClone(new Map([['a', 1]])).get('a'));`),
  ]);
  assert.ok(files.includes('copy true a.txt 3 text/plain 5'), files.join('\n'));
  assert.ok(others.includes('copy 1'), others.join('\n'));
}, 60_000);
