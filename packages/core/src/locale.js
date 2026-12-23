// The app locale: the one tag of the app's `locales` (bake.config.ts) a screen renders in, and its
// writing direction. Native hosts resolve it in the core (bake-core locale.rs) when a root opens,
// before the first render, and hand it over as `globalThis.__bakeAppLocale`; the web resolves it
// here from the saved choice and `navigator.languages`. tests/locale/cases.json keeps both equal.
//
//   import { locale, dir, setLocale } from '@bake-native/core';
//   const t = i18n(locale());   // a synchronous translation table in the bundle
//   setLocale('ko');            // the app's own choice: from the next launch or page load on
//
// Both are fixed for the life of the screen. `bake build` bakes first screens in the
// first tag only; in another language a native host shows no first screen until JS has rendered.

/** `zh-Hant-TW` → { language, script, region } (`_` accepted for `-`), or null. */
function parse(tag) {
  const parts = String(tag).split(/[-_]/).filter(Boolean);
  const language = parts.shift();
  if (!language || !/^[A-Za-z]{2,8}$/.test(language)) return null;
  const t = { language: language.toLowerCase(), script: null, region: null };
  for (const p of parts) {
    if (!t.script && !t.region && /^[A-Za-z]{4}$/.test(p)) t.script = p[0].toUpperCase() + p.slice(1).toLowerCase();
    else if (!t.region && (/^[A-Za-z]{2}$/.test(p) || /^\d{3}$/.test(p))) t.region = p.toUpperCase();
    else break;
  }
  return t;
}

/** The script, or the language's default where it has several (Chinese by region, Serbian). */
function scriptOf(t) {
  if (t.script) return t.script;
  if (t.language === 'zh') return ['TW', 'HK', 'MO'].includes(t.region) ? 'Hant' : 'Hans';
  if (t.language === 'sr') return 'Cyrl';
  return null;
}

const same = (a, b) => a && b && a.language === b.language && a.script === b.script && a.region === b.region;

/** The tag of `supported` a user with `preferred` languages sees. */
export function resolveLocale(preferred, supported) {
  const tags = supported.map(parse);
  for (const p of preferred) {
    const want = parse(p);
    if (!want) continue;
    const exact = tags.findIndex((t) => same(t, want));
    if (exact >= 0) return supported[exact];
    const candidates = tags.flatMap((t, i) =>
      t && t.language === want.language && scriptOf(t) === scriptOf(want) ? [i] : [],
    );
    const pick = candidates.find((i) => !tags[i].region) ?? candidates[0];
    if (pick !== undefined) return supported[pick];
  }
  return supported.length ? supported[0] : null;
}

/** resolveLocale with the app's own saved choice (setLocale; '' none) first. */
export function resolveWithSaved(saved, preferred, supported) {
  return resolveLocale(saved ? [saved, ...preferred] : preferred, supported);
}

const RTL_SCRIPTS = new Set(['Arab', 'Hebr', 'Thaa', 'Syrc', 'Nkoo', 'Adlm', 'Rohg', 'Mand', 'Samr']);
const RTL_LANGUAGES = new Set([
  'ar',
  'he',
  'iw',
  'fa',
  'ur',
  'ps',
  'sd',
  'ug',
  'ckb',
  'yi',
  'ji',
  'dv',
  'syr',
  'arc',
  'nqo',
  'mzn',
  'glk',
  'lrc',
]);

/** Whether `tag` is written right to left. */
export function isRtl(tag) {
  const t = parse(tag);
  if (!t) return false;
  return t.script ? RTL_SCRIPTS.has(t.script) : RTL_LANGUAGES.has(t.language);
}

/** The app's `locales` (bake.config.ts), set by the build; `['en']` without any. */
const LOCALES = typeof __BAKE_LOCALES__ === 'undefined' ? ['en'] : __BAKE_LOCALES__;

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;
const IS_NATIVE = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ !== 'web';

let resolved;

/** The web's saved choice (setLocale): localStorage, when it can be read. */
const WEB_KEY = 'bakenative.locale';
function savedOnWeb() {
  try {
    return globalThis.localStorage?.getItem(WEB_KEY) ?? null;
  } catch {
    return null;
  }
}

/** The tag this screen renders in: one of the app's `locales`. */
export function locale() {
  if (resolved) return resolved;
  const g = globalThis;
  const app = g.__bakeAppLocale;
  if (app?.tag) {
    if (IS_DEV && app.warning) console.warn(app.warning);
    return (resolved = app.tag);
  }
  const os = g.navigator?.languages?.length
    ? g.navigator.languages
    : g.navigator?.language
      ? [g.navigator.language]
      : [];
  return (resolved = resolveWithSaved(savedOnWeb() ?? '', os, LOCALES));
}

/** `'rtl'` or `'ltr'`: the screen's writing direction, from `locale()`; on the web, the
 *  `<html dir>` attribute when set. */
export function dir() {
  const g = globalThis;
  if (typeof __BAKE_TARGET__ === 'undefined' || __BAKE_TARGET__ === 'web') {
    const set = g.document?.documentElement?.getAttribute?.('dir');
    if (set === 'rtl' || set === 'ltr') return set;
  }
  return g.__bakeAppLocale?.dir ?? (isRtl(locale()) ? 'rtl' : 'ltr');
}

/**
 * The app's own language choice: one of its `locales`, or null / '' to follow the device again.
 * Saved by the host (localStorage on the web) and resolved before the user's languages from the next
 * launch or page load on; the open screens keep their locale. Where the embedding app gives the
 * language, nothing is saved.
 */
export function setLocale(tag) {
  if (tag === '') tag = null;
  if (tag !== null && !LOCALES.includes(tag))
    throw new RangeError(`setLocale(${JSON.stringify(tag)}): not one of the app's locales (${LOCALES.join(', ')})`);
  const host = globalThis.__bakeAppLocale?.host;
  if (host) {
    console.warn(`setLocale(): nothing was saved. The host app sets the language of this screen (${host}).`);
    return;
  }
  const saveOnHost = globalThis.__bakeSetLocale;
  if (typeof saveOnHost === 'function') {
    saveOnHost(tag ?? '');
    return;
  }
  if (IS_NATIVE) {
    // One language: nothing to choose. Several without a key: a bundle from before the manifest had `app`.
    if (LOCALES.length > 1) console.warn('setLocale(): nothing was saved. Build this app again with this BakeNative.');
    return;
  }
  try {
    if (tag === null) globalThis.localStorage?.removeItem(WEB_KEY);
    else globalThis.localStorage?.setItem(WEB_KEY, tag);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** Reset cached locale resolution in virtual component tests (`@bake-native/<renderer>/test`). */
export function __setTestLocale(tag) {
  resolved = tag ?? undefined;
  if (tag) {
    globalThis.__bakeAppLocale = { tag, dir: isRtl(tag) ? 'rtl' : 'ltr' };
  } else {
    delete globalThis.__bakeAppLocale;
  }
}
