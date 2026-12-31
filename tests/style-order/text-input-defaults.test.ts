import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const fields = `<View>
  <TextInput /><TextInput multiline={true} />
  <TextInput className="custom" /><TextInput multiline={true} className="custom" />
  <TextInput className="inherit" /><TextInput multiline={true} className="inherit" />
</View>`;
const apps = {
  react: `import { createRoot } from 'react-dom/client'; import { TextInput, View } from '@bake-native/react';
    createRoot(document.querySelector('main')).render(${fields});`,
  octane: `import { createRoot } from 'octane'; import { TextInput, View } from '@bake-native/octane';
    function App() @{ ${fields} }
    createRoot(document.querySelector('main')).render(App, {});`,
};

for (const name of ['react', 'octane'] as const) {
  test(`${name} TextInput defaults stay local and yield to app classes`, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(`<style>
        body { font-family: serif }
        .custom { font-family: monospace; padding: 1px 2px 3px 4px }
        .inherit { font-family: inherit }
      </style>
      <aside><input><textarea></textarea><input data-slot="input" class="custom"><textarea data-slot="textarea" class="custom"></textarea></aside>
      <main></main>`);
      const measure = (root: string) =>
        page.evaluate(
          (selector: string) =>
            Array.from(document.querySelectorAll(selector + ' :is(input, textarea)'), (field) => {
              const s = getComputedStyle(field);
              return [field.localName, s.fontFamily, s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft];
            }),
          root,
        );
      const controls = await measure('aside');
      const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ type: 'module', content: await bundle(name, apps[name], {}) });
      await page.waitForSelector('main textarea.inherit', { timeout: 5000 });
      assert.deepEqual(await measure('aside'), controls);
      const values = await measure('main');
      assert.deepEqual(values, [
        ['input', 'system-ui', '0px', '0px', '0px', '0px'],
        ['textarea', 'system-ui', '0px', '0px', '0px', '0px'],
        ['input', 'monospace', '1px', '2px', '3px', '4px'],
        ['textarea', 'monospace', '1px', '2px', '3px', '4px'],
        ['input', 'serif', '0px', '0px', '0px', '0px'],
        ['textarea', 'serif', '0px', '0px', '0px', '0px'],
      ]);
    } finally {
      await browser.close();
    }
  });
}
