// A layer that is open already keeps the focus where it is when the order of the layers changes. A browser
// gives the focus to a control with the attribute `autofocus` each time a popover opens. The renderers do not
// write that attribute in the page, but the first HTML from a server can have it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { newPage, repo } from './built-app.ts';

test('raising an open layer leaves the focus on its control', async () => {
  const page = await newPage();
  await page.setContent(
    `<div id="a"><button id="chosen">a</button><input id="field" autofocus></div><div id="b">b</div>`,
  );
  const source = readFileSync(join(repo, 'packages/core/src/top-layer.js'), 'utf8');
  await page.addScriptTag({ type: 'module', content: `${source}\nwindow.placeOnTop = placeOnTop;` });
  await page.waitForFunction(() => 'placeOnTop' in window);
  const seen = await page.evaluate(() => {
    const { placeOnTop } = window as any;
    const [a, b, chosen] = ['a', 'b', 'chosen'].map((id) => document.getElementById(id)!);
    const shown = placeOnTop([], [a, b]);
    const opened = document.activeElement?.id;
    chosen.focus();
    placeOnTop(shown, [b, a]);
    return [opened, document.activeElement?.id];
  });
  // The first one is the control: the browser does move the focus when the layer opens.
  assert.deepEqual(seen, ['field', 'chosen']);
});
