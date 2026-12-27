/**
 * How the app's page meets the screen's unsafe edges: `viewport-fit` of CSS Round Display. `auto`
 * keeps the page clear of them, `cover` gives it the whole screen and it pads itself with
 * `env(safe-area-inset-*)`.
 */
export type BakeViewportFit = 'auto' | 'cover';

/** What is wrong with `viewportFit` in bake.config.ts; undefined when nothing is. */
export function viewportFitError(value: unknown): string | undefined {
  if (value === undefined || value === 'auto' || value === 'cover') return undefined;
  if (value === 'contain')
    return "viewportFit has no 'contain'. Leave it out or write 'auto': the page then already starts below the status bar.";
  return `viewportFit must be 'auto' or 'cover', received ${JSON.stringify(value) ?? String(value)}`;
}

/** The page's `<meta name="viewport">`. */
export function viewportMeta(fit?: BakeViewportFit): string {
  return `<meta name="viewport" content="width=device-width, initial-scale=1${fit === 'cover' ? ', viewport-fit=cover' : ''}">`;
}

/**
 * What manifest.json says of it. Only the phone hosts read it: a desktop window has no unsafe edges.
 * `auto` writes nothing.
 */
export function manifestViewportFit(target: string, fit?: BakeViewportFit): { viewportFit?: 'cover' } {
  return fit === 'cover' && (target === 'ios' || target === 'android') ? { viewportFit: 'cover' } : {};
}
