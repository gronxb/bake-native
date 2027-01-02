// B1 and B2 in real apps, built by the CLI of the checkout, with React and with Octane.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';

const source = (renderer) => {
  const when = (test, jsx) => (renderer === 'react' ? `{${test} ? (${jsx}) : null}` : `@if (${test}) {${jsx}}`);
  const field = (id) => `<TextInput nativeID="${id}" accessibilityLabel="${id}" />`;
  const body = `<View>
    <Modal visible={show === 'edit'} transparent={true}>
      ${field('g')}${field('h')}
      ${when('!done', `<TextInput nativeID="name" accessibilityLabel="name" onKeyDown={(e) => { if (e.key === 'Tab') setDone(true); }} />`)}
      ${when('done', `<Text>{'saved'}</Text>`)}
      ${field('j')}${field('k')}
    </Modal>
    <Modal visible={show === 'list'} transparent={true} onKeyDown={(e) => { if (globalThis.stop) e.stopPropagation(); }}>
      <List data={rows} itemHeight={40} keyExtractor={(r) => 'r' + r} style={{ height: 200 }}
        renderItem={({ item }) => <TextInput nativeID={'r' + item} accessibilityLabel={'r' + item} style={{ height: 30 }} />} />
    </Modal>
  </View>`;
  const state = `const [show, setShow] = useState(''); const [done, setDone] = useState(false);
  useEffect(() => { globalThis.show = (x) => { setDone(false); setShow(x); }; }, []);`;
  return `import { List, Modal, Text, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
const rows = Array.from({ length: 200 }, (_, i) => i);
export function App() ${renderer === 'react' ? `{ ${state} return (${body}); }` : `@{ ${state} ${body} }`}
`;
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/** Returns how many are wrong. */
export async function runApps({ repo }, browser) {
  const parent = join(repo, 'tests/e2e/.out');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'tab-cases-'));
  let wrong = 0;
  try {
    for (const renderer of ['react', 'octane']) {
      const root = join(dir, renderer);
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), source(renderer));
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: `tab-cases-${renderer}`, private: true, type: 'module', dependencies: { [`@bake-native/${renderer}`]: 'workspace:*' } }));
      await promisify(execFile)(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'web'], { cwd: repo });
      const web = join(root, 'dist/web');
      const server = createServer((req, res) => {
        const path = new URL(req.url, 'http://x').pathname;
        try {
          const body = readFileSync(join(web, path === '/' ? 'index.html' : path));
          res.writeHead(200, { 'content-type': TYPES[extname(path) || '.html'] ?? 'application/octet-stream' }).end(body);
        } catch { res.writeHead(404).end(); }
      });
      await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
      const page = await browser.newPage();
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        await page.waitForFunction(() => 'show' in globalThis);
        const at = () => page.evaluate(() => document.activeElement.id || document.activeElement.localName);
        const tell = (name, got, want) => {
          wrong += got !== want;
          console.log(`${got === want ? 'right' : 'WRONG'}  ${renderer.padEnd(6)} ${name}: ${got}${got === want ? '' : `, expected ${want}`}`);
        };
        for (const [key, want] of [['Tab', 'j'], ['Shift+Tab', 'h']]) {
          await page.evaluate(() => globalThis.show('edit'));
          await page.locator('#name').focus();
          await page.keyboard.press(key);
          await page.locator('#name').waitFor({ state: 'detached' });
          tell(`B1 a field that ends its edit on Tab, ${key}`, await at(), want);
        }
        await page.evaluate(() => globalThis.show('list'));
        await page.locator('#r0').waitFor();
        await page.evaluate(() => (document.querySelector('[data-bake-virtual]').scrollTop = 1600));
        await page.locator('#r48').waitFor({ state: 'attached' });
        await page.waitForTimeout(300);
        for (const stop of [false, true]) {
          await page.evaluate((x) => (globalThis.stop = x), stop);
          await page.locator('#r40').focus();
          const rows = [];
          for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); rows.push(await at()); }
          tell(`B2 a scrolled List${stop ? ', stopPropagation' : ''}`, rows.join(' '), 'r41 r42 r43 r44 r45 r46 r47 r48');
        }
      } finally {
        await page.close();
        server.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return wrong;
}
