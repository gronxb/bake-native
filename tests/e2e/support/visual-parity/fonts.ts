// Reference CSS and font injection rules so Chromium renders with the exact same fonts and
// OS font-smoothing model as each native target.
import type { NativePlatform } from './geometry.ts';

export interface ReferenceCssOptions {
  readonly platform: NativePlatform;
  /** Whether the Brownfield catalog builds this screen with Geist Sans (`fonts.geist !== false`). */
  readonly geist: boolean;
  /** Whether the Brownfield catalog also bundles Geist Mono (`fonts.mono === true`). */
  readonly mono: boolean;
  /** Optional extra CSS appended for a specific scenario (never changes layout). */
  readonly extraCss?: string;
}

const GEIST_SANS_FACE = `@font-face {
  font-family: "Geist";
  src: url("/packages/core/fonts/Geist-Variable.ttf") format("truetype");
  font-weight: 100 900;
  font-style: normal;
}`;

const GEIST_MONO_FACE = `@font-face {
  font-family: "Geist Mono";
  src: url("/packages/core/fonts/GeistMono-Variable.ttf") format("truetype");
  font-weight: 100 900;
  font-style: normal;
}`;

const BROWNFIELD_GEIST_ROOT = `:root {
  --font-sans: "Geist", system-ui, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, monospace;
  font-family: var(--font-sans);
}`;

/**
 * Matches `tests/e2e/parity5/cell.ts` `REFERENCE_CSS`:
 * iOS and Android do not perform macOS CoreText subpixel dilation (`auto` smoothing), so Chromium
 * running on a macOS host must use `antialiased` to match iOS/Android glyph ink.
 */
const MOBILE_SMOOTHING_CSS = '*, *::before, *::after { -webkit-font-smoothing: antialiased !important; }';

/**
 * macOS GPUI defaults unstyled text to `.SystemUIFont` (SF Pro sans-serif) instead of Chromium's
 * Times serif UA default, and `bake-css`'s UA sheet sets `font-family: system-ui` on form controls
 * (whereas macOS Chromium defaults `<button>` to Arial). `:where(...)` carries zero specificity so
 * any example's own `font-family` rule always wins.
 */
const MACOS_DEFAULT_FONT_CSS = [
  ':where(:root) { font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }',
  ':where(button, input, select, textarea) { font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }',
].join('\n');

/**
 * Builds the reference CSS to inject into Chromium for a given native platform and catalog font
 * configuration.
 * - Mobile (`ios`, `android`): Brownfield injects Geist (+ optional Geist Mono) unless
 *   `fonts.geist === false`, and disables macOS font smoothing dilation.
 * - macOS: Sets zero-specificity `-apple-system` root default to match GPUI's `.SystemUIFont`
 *   while keeping the platform's own smoothing behavior.
 * - Windows: Runs the example's own bundle without Brownfield Geist injection.
 */
export function buildReferenceCss(options: ReferenceCssOptions): string {
  const parts: string[] = [];
  const isMobile = options.platform === 'ios' || options.platform === 'android';

  if (isMobile && options.geist) {
    parts.push(GEIST_SANS_FACE);
    if (options.mono) parts.push(GEIST_MONO_FACE);
    parts.push(BROWNFIELD_GEIST_ROOT);
  }

  if (isMobile) {
    parts.push(MOBILE_SMOOTHING_CSS);
  }

  if (options.platform === 'macos') {
    parts.push(MACOS_DEFAULT_FONT_CSS);
  }

  if (options.extraCss?.trim()) {
    parts.push(options.extraCss.trim());
  }

  return parts.join('\n');
}
