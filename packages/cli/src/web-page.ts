import type { BakeViewportFit } from './viewport-fit.ts';
import { viewportMeta } from './viewport-fit.ts';
import { withFavicon } from './web-favicon.ts';

/** The page around a web app, for `bake build` and `bake dev`. `entry` is the module that starts it. */
export function webPage(page: { entry: string; favicon?: string; viewportFit?: BakeViewportFit; head?: string }) {
  return withFavicon(
    `<!doctype html>
<html><head><meta charset="utf-8">${viewportMeta(page.viewportFit)}${page.head ?? ''}</head>
<body><div id="root"></div><script type="module" src="${page.entry}"></script></body></html>
`,
    page.favicon,
  );
}
