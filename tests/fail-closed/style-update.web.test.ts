// A style that has a CSS shorthand next to one of its longhands, updated in a browser. Setting the
// shorthand again would reset the longhand, which the renderer sees as unchanged.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { test } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(join(repoRoot, 'tests/e2e/package.json'))('playwright');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const screen = (renderer: string) => {
  const body = `<View testID="row" style={{ flexDirection: 'row' }}>
    <Pressable testID="next" onPress={() => setN(2)}><Text>Next</Text></Pressable>
    <View testID="flex" style={{ flex: n + ' 1 0%', flexShrink: 3 }} />
    <View testID="box" style={{ padding: n * 10 + 'px ' + n * 20 + 'px', paddingTop: 4, margin: n, marginLeft: 7 }} />
  </View>`;
  return `import { useState } from '${renderer}';
import { Pressable, Text, View } from '@bake-native/${renderer}';
export ${renderer === 'react' ? 'default function App() {' : 'function App() @{'}
  const [n, setN] = useState(1);
  ${renderer === 'react' ? `return ${body};` : body}
}
`;
};

test.for(['react', 'octane'])('%s keeps a longhand when the shorthand next to it changes', async (renderer) => {
  const root = mkdtempSync(join(tmpdir(), `bake-style-update-${renderer}-`));
  const browser = await chromium.launch();
  try {
    symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'package.json'), '{ "name": "style-update", "private": true, "type": "module" }');
    writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), screen(renderer));
    const args = ['build', '--root', root, '--target', 'web', '--out', join(root, 'dist')];
    execFileSync(process.execPath, [join(repoRoot, 'packages/cli/dist/bake.js'), ...args], { cwd: repoRoot });
    const page = await browser.newPage();
    await page.route('http://app.test/**', (route: any) => {
      const path = new URL(route.request().url()).pathname;
      const file = join(root, 'dist/web', path === '/' ? 'index.html' : path);
      try {
        return route.fulfill({ body: readFileSync(file), contentType: MIME[extname(file)] });
      } catch {
        return route.fulfill({ status: 404 });
      }
    });
    await page.goto('http://app.test/');
    const styles = () =>
      page.evaluate(() => {
        const of = (id: string) => window.getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!);
        return { flex: of('flex').flex, padding: of('box').padding, margin: of('box').margin };
      });
    assert.deepEqual(await styles(), { flex: '1 3 0%', padding: '4px 20px 10px', margin: '1px 1px 1px 7px' });
    await page.getByTestId('next').click();
    await page.waitForFunction(
      () => window.getComputedStyle(document.querySelector('[data-testid="flex"]')!).flexGrow === '2',
    );
    assert.deepEqual(await styles(), { flex: '2 3 0%', padding: '4px 40px 20px', margin: '2px 2px 2px 7px' });
  } finally {
    await browser.close();
    rmSync(root, { recursive: true, force: true });
  }
});
