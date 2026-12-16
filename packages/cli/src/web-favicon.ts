import { dirname, resolve } from 'node:path';

/** Where `bake dev` serves the app icon on the web. */
export const DEV_FAVICON_URL = '/__bake/favicon.png';

/** The file `bake build` puts next to the generated index.html; the bundler hashes and emits it. */
export const BUILD_FAVICON_FILE = 'favicon.png';

/** A favicon without a request: browsers then skip their implicit `/favicon.ico` fetch. */
export const EMPTY_FAVICON = 'data:,';

/**
 * The web favicon of an app: the PNG `app.icon` names in bake.config.ts (validated when the config
 * loads), resolved against the config's folder. Undefined when there is no config or no `app.icon`.
 */
export function webIconPath(config: { file: string; config: { app?: { icon?: unknown } } } | null | undefined) {
  const icon = config?.config.app?.icon;
  return typeof icon === 'string' && icon ? resolve(dirname(config!.file), icon) : undefined;
}

/** The `<link rel="icon">` for `href`, or for the empty favicon when the app has no icon. */
export function faviconLink(href?: string): string {
  return href
    ? `<link rel="icon" type="image/png" href="${escapeAttribute(href)}">`
    : `<link rel="icon" href="${EMPTY_FAVICON}">`;
}

/** `html` with a favicon link before `</head>` (unchanged when it already has one). */
export function withFavicon(html: string, href?: string): string {
  if (/<link\b[^>]*\brel\s*=\s*["']?(?:shortcut\s+)?icon\b/i.test(html)) return html;
  const at = html.search(/<\/head\s*>/i);
  if (at < 0) throw new Error('withFavicon: the page has no </head>');
  return html.slice(0, at) + faviconLink(href) + html.slice(at);
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
