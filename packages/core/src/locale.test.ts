// The app locale (locale.js) against the cases the core's resolver passes (bake-core locale.rs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, vi } from 'vitest';
import { isRtl, resolveLocale, resolveWithSaved } from './locale.js';

const cases = JSON.parse(readFileSync(new URL('../../../tests/locale/cases.json', import.meta.url), 'utf8'));

test('resolves the shared cases as the core does', () => {
  for (const c of cases.resolve) assert.equal(resolveLocale(c.preferred, c.supported), c.locale, JSON.stringify(c));
  assert.equal(resolveLocale(['en'], []), null);
});

test('a saved choice comes first, as the core resolves it', () => {
  for (const c of cases.saved)
    assert.equal(resolveWithSaved(c.saved, c.preferred, c.supported), c.locale, JSON.stringify(c));
});

test('writing direction of the shared cases', () => {
  for (const c of cases.dir) assert.equal(isRtl(c.locale) ? 'rtl' : 'ltr', c.dir, c.locale);
});

test("locale() reads the host's value, else resolves navigator.languages", async () => {
  globalThis.__bakeAppLocale = { tag: 'ko', dir: 'ltr' };
  const host = await import('./locale.js?host');
  assert.equal(host.locale(), 'ko');
  assert.equal(host.dir(), 'ltr');
  delete globalThis.__bakeAppLocale;
  const web = await import('./locale.js?web');
  // Without a build (no __BAKE_LOCALES__) the app has one locale, en.
  assert.equal(web.locale(), 'en');
  assert.equal(web.dir(), 'ltr');
});

test("dir() reads web document.documentElement dir when set, else the host's dir", async () => {
  const html = {
    attrs: { dir: 'rtl' },
    getAttribute(k) {
      return this.attrs[k] ?? null;
    },
  };
  const prevDoc = globalThis.document;
  globalThis.document = { documentElement: html };
  globalThis.__bakeAppLocale = { tag: 'en', dir: 'ltr' };
  try {
    const m = await import('./locale.js?html');
    assert.equal(m.dir(), 'rtl');
    html.attrs = {};
    assert.equal(m.dir(), 'ltr');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    delete globalThis.__bakeAppLocale;
  }
});

test('setLocale saves the choice the next resolution puts first', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  try {
    const a = await import('./locale.js?save');
    assert.throws(() => a.setLocale('ko'), RangeError); // without a build, the app has en only
    a.setLocale('en');
    assert.equal(store.get('bakenative.locale'), 'en');
    a.setLocale(null);
    assert.equal(store.has('bakenative.locale'), false);
    a.setLocale('en');
    a.setLocale('');
    assert.equal(store.has('bakenative.locale'), false);
    // The host's function when there is one.
    let sent;
    globalThis.__bakeSetLocale = (t) => {
      sent = t;
    };
    a.setLocale('en');
    assert.equal(sent, 'en');
  } finally {
    delete globalThis.localStorage;
    delete globalThis.__bakeSetLocale;
  }
});

/** `run` with a native build of an app in two languages, and what it warned. */
async function onNative(run: (m: typeof import('./locale.js')) => void): Promise<string[]> {
  const g = globalThis as Record<string, unknown>;
  Object.assign(g, { __BAKE_LOCALES__: ['en', 'ko'], __BAKE_TARGET__: 'ios', __BAKE_DEV__: true });
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (text: string) => void warnings.push(text);
  try {
    vi.resetModules();
    run(await import('./locale.js'));
  } finally {
    console.warn = warn;
    for (const key of ['__BAKE_LOCALES__', '__BAKE_TARGET__', '__BAKE_DEV__', '__bakeAppLocale', '__bakeSetLocale'])
      delete g[key];
  }
  return warnings;
}

test('setLocale under a language of the host app saves nothing and names the property', async () => {
  const saved: string[] = [];
  globalThis.__bakeSetLocale = (tag: string) => void saved.push(tag);
  globalThis.__bakeAppLocale = { tag: 'ko', dir: 'ltr', host: 'BakeNativeRootView.language' };
  const warnings = await onNative((m) => {
    assert.throws(() => m.setLocale('de'), RangeError);
    m.setLocale('en');
  });
  assert.deepEqual(saved, []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /nothing was saved.*BakeNativeRootView\.language/);
});

test('setLocale of a bundle without a key to save under says so', async () => {
  globalThis.__bakeAppLocale = { tag: 'en', dir: 'ltr' };
  const warnings = await onNative((m) => m.setLocale('ko'));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /nothing was saved/);
});

test("locale() warns once about a host language the app doesn't have", async () => {
  globalThis.__bakeAppLocale = { tag: 'en', dir: 'ltr', warning: 'no "de"' };
  const warnings = await onNative((m) => {
    assert.equal(m.locale(), 'en');
    assert.equal(m.locale(), 'en');
  });
  assert.deepEqual(warnings, ['no "de"']);
});
