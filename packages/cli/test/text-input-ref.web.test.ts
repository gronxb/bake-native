import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { compile } from 'octane/compiler';
import { build } from 'vite';
import { test } from 'vitest';

const { chromium } = createRequire(resolve('tests/e2e/package.json'))('playwright');

for (const renderer of ['react', 'octane']) {
  test(renderer + ' TextInput refs focus, blur and detach in Chromium', async () => {
    const entry = resolve('packages', renderer, renderer === 'react' ? 'src/ref-test.js' : 'src/ref-test.tsrx');
    const setup =
      renderer === 'react'
        ? `import {createRoot} from 'react-dom/client';
         import {createElement} from 'react';
         import {TextInput} from './components.js';
         const render = (root, props) => root.render(createElement(TextInput, props));`
        : `import {createRoot} from 'octane';
         import {TextInput} from './components.tsrx';
         function App(props) @{ <div><TextInput multiline={props.multiline} ref={props.ref} /></div> }
         const render = (root, props) => root.render(App, props);`;
    const output = await build({
      configFile: false,
      resolve: { dedupe: ['octane', 'react', 'react-dom'] },
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.BAKE_TARGET': '"web"' },
      plugins: [
        {
          name: 'text-input-ref',
          resolveId(id) {
            if (id === 'ref-test') return entry;
          },
          load(id) {
            if (id.replaceAll('\\', '/') === entry.replaceAll('\\', '/'))
              return (
                setup +
                `
            window.mount = (multiline, callback) => {
              const root = createRoot(document.body);
              window.field = {current: null};
              render(root, {multiline, ref: callback ? (node) => { field.current = node; } : field});
              window.removeField = () => root.unmount();
            };`
              );
          },
          transform(code, id) {
            if (id.endsWith('.tsrx')) return compile(code, id, { mode: 'client', hmr: false }).code;
          },
        },
      ],
      build: { write: false, rollupOptions: { input: 'ref-test', output: { format: 'iife' } } },
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      assert.ok('output' in output);
      await page.addScriptTag({ content: output.output.find((item) => item.type === 'chunk').code });
      for (const multiline of [false, true]) {
        for (const callback of [false, true]) {
          await page.evaluate(`window.mount(${multiline}, ${callback})`);
          const input = page.locator(multiline ? 'textarea' : 'input');
          await input.waitFor();
          assert.equal(await input.evaluate((el) => globalThis.field.current === el), true);
          await page.evaluate('window.field.current.focus()');
          assert.equal(await input.evaluate((el) => el === document.activeElement), true);
          await page.evaluate('window.field.current.blur()');
          assert.equal(await input.evaluate((el) => el === document.activeElement), false);
          await page.evaluate('window.removeField()');
          await input.waitFor({ state: 'detached' });
          assert.equal(await page.evaluate('window.field.current'), null);
        }
      }
    } finally {
      await browser.close();
    }
  });
}
