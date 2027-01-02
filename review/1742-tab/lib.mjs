import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The tools of a checkout whose packages are installed and built. */
export async function tools(checkout) {
  const repo = resolve(checkout);
  const from = createRequire(join(repo, 'tests/e2e/package.json'));
  const { build } = await import(pathToFileURL(createRequire(join(repo, 'package.json')).resolve('vite')).href);
  return { repo, build, playwright: from('playwright') };
}

/** web-overlay.js and web-tab-order.js of the checkout as one script. */
export async function coreOf({ repo, build }) {
  const src = join(repo, 'packages/core/src').replaceAll('\\', '/');
  const id = join(repo, 'tests/e2e/tab-cases-entry.js');
  const code = `export { keepTabOrder } from '${src}/web-tab-order.js'; export { syncOverlay } from '${src}/web-overlay.js';`;
  const out = await build({
    configFile: false, root: repo, logLevel: 'error',
    plugins: [{ name: 'entry', enforce: 'pre', resolveId: (x) => (x === id ? id : null), load: (x) => (x === id ? code : null) }],
    build: { write: false, minify: false, lib: { entry: id, formats: ['iife'], name: 'core' } },
  });
  return (Array.isArray(out) ? out : [out])[0].output.find((x) => x.type === 'chunk').code;
}

/** One page with the Modal of the checkout and one with a <dialog>. */
export async function pages(browser, core) {
  const script = readFileSync(new URL('page.js', import.meta.url), 'utf8');
  const open = async (content) => {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><body></body>');
    for (const c of content) await page.addScriptTag({ content: c });
    return page;
  };
  return { modal: await open([core, script]), dialog: await open([script]) };
}

/** Where the focus is after each key. */
export async function walk(page, isDialog, { screen, from, keys, handlers = [] }) {
  await page.evaluate(([s, d, f, h]) => T.open(s, d, f, h), [screen, isDialog, from, handlers]);
  const at = [];
  for (const key of keys) {
    await page.keyboard.press(key);
    at.push(await page.evaluate(() => T.active()));
  }
  await page.evaluate(() => T.close());
  return at;
}
