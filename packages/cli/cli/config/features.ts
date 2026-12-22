import { isRtl } from '@bake-native/core/host';
import type { ResumableWake } from '../../src/native-chunks.ts';
import { locate } from './source.ts';
import type { FailFn, ResolvedDevtoolsConfig } from './types.ts';

/** The targets that do not lay out right to left yet (bake-css RTL_PENDING_TARGETS). */
const RTL_PENDING_TARGETS: string[] = [];

export function validateSourcemap(value: unknown, text: string, fail: FailFn): boolean {
  if (value === undefined || value === true || value === 'hidden') return true;
  if (value === false) return false;
  fail(locate(text, 'sourcemap'), 'sourcemap must be true, false, or "hidden"');
}

export function validateDevtools(raw: unknown, text: string, fail: FailFn): ResolvedDevtoolsConfig | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean') {
    return { enabled: raw, open: raw };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(locate(text, 'devtools'), 'devtools must be a boolean or an object { enabled, open, port }');
  }
  const obj = raw as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (k !== 'enabled' && k !== 'open' && k !== 'port') {
      fail(locate(text, k) || locate(text, 'devtools'), `devtools: unknown key "${k}"`);
    }
  }
  const boolField = (val: unknown, name: string, fallback: boolean): boolean => {
    if (val === undefined) return fallback;
    if (typeof val !== 'boolean') {
      fail(locate(text, name) || locate(text, 'devtools'), `devtools.${name} must be a boolean`);
    }
    return val;
  };
  const enabled = boolField(obj.enabled, 'enabled', true);
  const open = boolField(obj.open, 'open', enabled);
  let port: number | undefined;
  if (obj.port !== undefined) {
    if (typeof obj.port !== 'number' || !Number.isInteger(obj.port) || obj.port < 0 || obj.port > 65535) {
      fail(locate(text, 'port') || locate(text, 'devtools'), 'devtools.port must be an integer between 0 and 65535');
    }
    port = obj.port;
  }
  return { enabled, open, port };
}

/** `direct`: true / false, or { exclude: [glob, ...] }. */
export function validateDirect(direct: unknown, text: string, fail: FailFn): { on: boolean; exclude: string[] } {
  if (direct === undefined || direct === true) return { on: true, exclude: [] };
  if (direct === false) return { on: false, exclude: [] };
  const at = locate(text, 'direct');
  const d = direct as Record<string, unknown> | null;
  if (d === null || typeof d !== 'object' || Array.isArray(d) || Object.keys(d).some((k) => k !== 'exclude'))
    fail(at, `direct must be true, false or { exclude: ['src/legacy/**'] }, not ${JSON.stringify(direct)}`);
  const exclude = d!.exclude ?? [];
  if (!Array.isArray(exclude) || exclude.some((g) => typeof g !== 'string' || g === ''))
    fail(
      locate(text, 'exclude') || at,
      `direct.exclude must be an array of globs relative to the app root, not ${JSON.stringify(exclude)}`,
    );
  return { on: true, exclude: exclude as string[] };
}

/** `css`: { webOnly: ['background-clip', ':has()', ...] }. */
export function validateCss(css: unknown, text: string, fail: FailFn): { webOnly: string[] } {
  if (css === undefined) return { webOnly: [] };
  const at = locate(text, 'css');
  const c = css as Record<string, unknown> | null;
  if (c === null || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some((k) => k !== 'webOnly'))
    fail(at, `css must be { webOnly: ['background-clip', ':has()'] }, not ${JSON.stringify(css)}`);
  const webOnly = c!.webOnly ?? [];
  if (!Array.isArray(webOnly) || webOnly.some((entry) => typeof entry !== 'string' || !entry.trim()))
    fail(
      locate(text, 'webOnly') || at,
      `css.webOnly must be an array of properties, declarations, pseudo-classes, pseudo-elements or at-rules, not ${JSON.stringify(webOnly)}`,
    );
  return { webOnly: (webOnly as string[]).map((entry) => entry.trim()) };
}

/** `registries`: { alias: 'https://…' | directory }, aliases in lowercase letters, digits and dashes. */
export function validateRegistries(registries: unknown, text: string, fail: FailFn): void {
  if (registries === undefined) return;
  const at = locate(text, 'registries');
  if (registries === null || typeof registries !== 'object' || Array.isArray(registries))
    fail(
      at,
      `registries must be an object, such as registries: { acme: 'https://example.com/registry' }, not ${JSON.stringify(registries)}`,
    );
  for (const [alias, location] of Object.entries(registries as Record<string, unknown>)) {
    if (!/^[a-z][a-z0-9-]*$/.test(alias))
      fail(locate(text, alias) || at, `registries: "${alias}" is not an alias (lowercase letters, digits and dashes)`);
    if (typeof location === 'string' && location) continue;
    const r = location as Record<string, unknown> | null;
    const ok =
      r !== null &&
      typeof r === 'object' &&
      !Array.isArray(r) &&
      typeof r.url === 'string' &&
      r.url !== '' &&
      Object.keys(r).every((k) => k === 'url' || k === 'headers') &&
      (r.headers === undefined ||
        (typeof r.headers === 'object' &&
          r.headers !== null &&
          Object.values(r.headers).every((v) => typeof v === 'string')));
    if (!ok)
      fail(
        locate(text, alias) || at,
        `registries.${alias} must be a URL or a directory, or { url, headers } with string headers, not ${JSON.stringify(location)}`,
      );
  }
}

/** `locales`: distinct BCP 47 language tags, at least one; a right-to-left one only when no
 *  declared target is still without right-to-left layout. */
export function validateLocales(locales: unknown, targets: string[], text: string, fail: FailFn): void {
  if (locales === undefined) return;
  const at = locate(text, 'locales');
  if (!Array.isArray(locales) || !locales.length)
    fail(
      at,
      `locales must be a non-empty array of language tags, such as locales: ['en', 'ko'], not ${JSON.stringify(locales)}`,
    );
  const seen = new Set<string>();
  (locales as unknown[]).forEach((tag, i) => {
    const where =
      (typeof tag === 'string' && locate(text, `'${tag}'`)) ||
      (typeof tag === 'string' && locate(text, `"${tag}"`)) ||
      at;
    if (typeof tag !== 'string' || !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(tag))
      fail(where, `locales[${i}]: ${JSON.stringify(tag)} is not a BCP 47 language tag (en, ko, zh-Hant, pt-BR)`);
    const key = (tag as string).toLowerCase();
    if (seen.has(key)) fail(where, `locales[${i}]: "${tag}" is listed twice`);
    seen.add(key);
    const pending = targets.filter((t) => RTL_PENDING_TARGETS.includes(t));
    if (isRtl(tag as string) && pending.length)
      fail(
        where,
        `locales[${i}]: "${tag}" is written right to left, and ${pending.join(' and ')} ${pending.length > 1 ? 'do' : 'does'} not lay out right-to-left text yet; a first screen would be baked left to right. Declare targets without ${pending.join(', ')}, or leave "${tag}" out for now`,
      );
  });
}

/** `bake`: a boolean (default true). */
export function validateBake(bake: unknown, text: string, fail: FailFn): void {
  if (bake === undefined || typeof bake === 'boolean') return;
  fail(
    locate(text, 'bake'),
    `bake must be true or false (false: this app's first screen is not baked), not ${JSON.stringify(bake)}`,
  );
}

/** `firstScreen: 'empty'` at the top level: the one screen of the app shows nothing at first, on purpose. */
export function validateFirstScreen(
  config: { firstScreen?: unknown; screens?: unknown; bake?: unknown },
  text: string,
  fail: FailFn,
): void {
  if (config.firstScreen === undefined) return;
  const at = locate(text, 'firstScreen');
  if (config.firstScreen !== 'empty')
    fail(at, `firstScreen must be 'empty' or left out, not ${JSON.stringify(config.firstScreen)}`);
  if (config.screens !== undefined)
    fail(
      at,
      "firstScreen is for an app with one screen; with screens, set it on the screen that is empty: screens: { main: { firstScreen: 'empty' } }",
    );
  if (config.bake === false)
    fail(
      at,
      "firstScreen: 'empty' has no effect with bake: false, which leaves the app without a first screen; remove one of them",
    );
}

/**
 * `resumable`: `true` (the default) shows the baked frame and evaluates the app right after it,
 * `'interaction'` waits for the first input, `false` evaluates the app at once.
 */
export function validateResumable(
  resumable: unknown,
  text: string,
  fail: FailFn,
): { enabled: boolean; wake: ResumableWake } {
  if (resumable === false) return { enabled: false, wake: 'frame' };
  if (resumable === true) return { enabled: true, wake: 'frame' };
  if (resumable === 'interaction') return { enabled: true, wake: 'interaction' };
  fail(
    locate(text, 'resumable'),
    `resumable must be true (start right after the baked frame), 'interaction' (start on the first input) or false (start at once), not ${JSON.stringify(resumable)}`,
  );
}
