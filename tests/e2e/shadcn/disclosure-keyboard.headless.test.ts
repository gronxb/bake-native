// The keyboard on the accordion and the collapsible of examples/shadcn, in headless Chromium. One key press toggles
// once, and a held key does what it does on a plain <button>: Enter clicks at every repeat, Space once when it goes up.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from '../../style-order/bundle.ts';

const ui = join(import.meta.dirname, '../../../examples/shadcn/src/ui').replaceAll('\\', '/');
const SOURCE = `import { createRoot, useState } from 'octane';
import { Text, View } from '@bake-native/octane';
import { AccordionItem } from '${ui}/accordion.tsrx';
import { Collapsible } from '${ui}/collapsible.tsrx';
globalThis.toggles = { accordion: 0, collapsible: 0, plain: 0 };
plain.onclick = () => plain.setAttribute('aria-expanded', String(++toggles.plain % 2 === 1));
function App() @{
  const [accordion, setAccordion] = useState(false);
  const [collapsible, setCollapsible] = useState(false);
  <View>
    <AccordionItem id="item" title="accordion" open={accordion}
      onToggle={() => { toggles.accordion++; setAccordion(!accordion); }}><Text>Answer</Text></AccordionItem>
    <Collapsible title="collapsible" open={collapsible}
      onToggle={() => { toggles.collapsible++; setCollapsible(!collapsible); }}><Text>Details</Text></Collapsible>
  </View>
}
createRoot(document.getElementById('box')).render(App, {});`;

let browser: Browser;
let script: string;
beforeAll(async () => {
  [browser, script] = await Promise.all([chromium.launch(), bundle('octane', SOURCE, {})]);
});
afterAll(() => browser?.close());

/** What `act` does to the button `name` on a fresh page: how often it toggles, and its state after that. */
async function toggled(name: string, act: (page: Page) => Promise<void>) {
  const page = await browser.newPage();
  try {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.setContent('<div id="box"></div><button id="plain" aria-expanded="false">plain</button>');
    await page.addScriptTag({ content: script, type: 'module' });
    const button = page.getByRole('button', { name, exact: true });
    await button.focus();
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    await act(page);
    // Two frames: every update of the last event is on the page.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.deepEqual(errors, []);
    return {
      toggles: await page.evaluate((key) => (globalThis as any).toggles[key] as number, name),
      expanded: await button.getAttribute('aria-expanded'),
    };
  } finally {
    await page.close();
  }
}

/** A key that stays down for `keydowns` events (the repeats of the system), then goes up. */
const hold = (key: string, keydowns: number) => async (page: Page) => {
  for (let i = 0; i < keydowns; i++) await page.keyboard.down(key);
  await page.keyboard.up(key);
};

// The plain <button> is the reference: its rows say what Chromium itself does.
describe.each(['plain', 'accordion', 'collapsible'])('%s', (name) => {
  test.each([
    ['Enter', 1, 1],
    ['Space', 1, 1],
    ['Enter', 3, 3],
    ['Space', 3, 1],
    ['Enter', 4, 4],
    ['Space', 4, 1],
  ])('%s with %i keydown events toggles %i times', async (key, keydowns, toggles) => {
    const expanded = String(toggles % 2 === 1);
    assert.deepEqual(await toggled(name, hold(key, keydowns)), { toggles, expanded });
  });

  test('a click toggles once', async () => {
    const click = (page: Page) => page.getByRole('button', { name, exact: true }).click();
    assert.deepEqual(await toggled(name, click), { toggles: 1, expanded: 'true' });
  });
});
