import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { validateViteConfig } from '../src/vite-config.ts';

test('invalid Vite config reports the field before a build starts', () => {
  assert.equal(validateViteConfig(undefined), undefined);
  assert.equal(validateViteConfig({}), undefined);
  for (const value of [null, [], 'vite.config.ts', () => ({})])
    assert.match(validateViteConfig(value)!, /vite must be an object/);
  assert.match(validateViteConfig({ plugins: {} })!, /vite.plugins/);
  assert.match(validateViteConfig({ build: true })!, /vite.build/);
  assert.match(validateViteConfig({ build: { outDir: 'elsewhere' } })!, /vite.build.outDir/);
  assert.match(validateViteConfig({ configFile: 'vite.config.ts' })!, /vite.configFile/);
});

test('one Bake config supplies Vite plugins, aliases and defines to web and Hermes without app Vite', () => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'bake-inline-vite-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const write = (name: string, text: string) => writeFileSync(join(root, name), text);
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  for (const name of ['bake-native', '@bake-native/core', '@bake-native/react', 'react', 'react-dom'])
    symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  write('package.json', '{"name":"inline-vite","type":"module"}');
  write('vite.config.ts', 'throw new Error("standalone config loaded")');
  write(
    'bake.config.ts',
    `
    import { defineConfig } from 'bake-native';
    export default defineConfig({
      targets: ['web', 'ios'],
      vite: {
        resolve: { alias: { '@label': ${JSON.stringify(join(root, 'src/label.ts'))} } },
        define: { __LABEL__: JSON.stringify('inline-label'), __BAKE_TARGET__: '"wrong-target"' },
        plugins: [{
          name: 'test-label',
          transform(code, id) {
            if (id.endsWith('label.ts')) return code.replace('before-plugin', 'after-plugin');
          },
          transformIndexHtml() { return [{ tag: 'meta', attrs: { name: 'inline-html' } }]; },
        }],
      },
    });`,
  );
  write('src/label.ts', "export const label = [__LABEL__, 'before-plugin', __BAKE_TARGET__].join('-');");
  write('src/App.tsx', "import { Text } from '@bake-native/react'; import { label } from '@label'; export function App() { return <Text>{label}</Text> }");
  for (const command of ['check', 'build']) {
    const result = spawnSync(
      process.execPath,
      [join(repo, 'packages/cli/dist/bake.js'), command, '--root', root, '--json'],
      {
        encoding: 'utf8',
        env: { ...process.env, NODE_PATH: undefined },
      },
    );
    assert.equal(result.status, 0, result.stderr + result.stdout);
    if (command === 'check') assert.equal(existsSync(join(root, 'dist')), false);
  }
  const html = readFileSync(join(root, 'dist/web/index.html'), 'utf8');
  assert.match(html, /<meta name="inline-html"/);
  const web = html.match(/src="([^"]+\.js)"/)![1];
  const chunks = join(root, 'dist/ios/chunks');
  const main = readdirSync(chunks).find((file) => file.startsWith('app-main-') && file.endsWith('.js'));
  assert.ok(main);
  for (const file of [join(root, 'dist/web', web), join(chunks, main)]) {
    const code = readFileSync(file, 'utf8');
    assert.match(code, /inline-label/);
    assert.match(code, /after-plugin/);
    assert.doesNotMatch(code, /wrong-target|before-plugin/);
  }
}, 60_000);
