// The rule `first-screen-empty`: the core lays out each baked first screen and looks whether it shows anything.
import { BAKED_FLAG_LIGHT_ONLY, encodeBaked } from '@bake-native/core/host';
import type { BuildFinding } from './build-checks.ts';
import { frameCss } from './build-frames.ts';
import type { SourceLocation } from './first-screen-report.ts';
import { execTool } from './tool-run.js';
import { nativeTool } from './toolchain.js';

export interface BakedScreen {
  /** The recorded first render (`previewCommit`). */
  preview: { mockBn: any; css: string };
  /** Where the root component of the screen starts. */
  at: SourceLocation;
  /** `screen "x": ` for a screen with a name. */
  prefix: string;
}

/** The screen that a first screen is laid out on: a phone, or the window of a desktop app. */
export function screenOf(target: string, [width, height]: readonly number[]) {
  return target === 'ios' || target === 'android'
    ? { width: 393, height: 852, dpr: 3, insets: [59, 0, 34, 0] }
    : { width, height, dpr: 1, insets: [0, 0, 0, 0] };
}

export function emptyScreenMessage(target: string, schemes: readonly string[], prefix = ''): string {
  const mode = schemes.length > 1 ? 'light and dark mode' : `${schemes[0]} mode`;
  return (
    `${prefix}no visible first frame on ${target} in ${mode}: until JavaScript has run, the app shows one empty color. ` +
    'The first render needs visible text outside SVG, a field, a native view, a box in another color than what is behind it, ' +
    'or a filled or stroked SVG shape. An image does not count, because images decode asynchronously. ' +
    'The build cannot see what is inside a native view, so it counts each one that has a size. ' +
    'fix: show something at once, for example text in the Suspense fallback (React) or the @pending branch (Octane), ' +
    'or set bake: false for this screen in createRouter() or, where it is allowed, for the app in bake.config.ts (first-screen-empty).'
  );
}

/** One error for each of these baked first screens that is one color everywhere, in light or in dark mode. */
export function emptyFirstScreens(
  screens: readonly BakedScreen[],
  target: string,
  viewport: readonly number[],
  run = (input: Buffer) => execTool(nativeTool('bake-css-lint'), ['--first-screens'], { input }),
): BuildFinding[] {
  if (!screens.length) return [];
  const files = screens.map(({ preview: { mockBn, css } }) => ({
    lightOnly: Boolean(mockBn._stats.readsColorScheme),
    bytes: encodeBaked(mockBn._root, {
      flags: mockBn._stats.readsColorScheme ? BAKED_FLAG_LIGHT_ONLY : 0,
      cssSource: frameCss(css, mockBn._stats.stylesheets ?? []),
    }),
  }));
  const head = {
    ...screenOf(target, viewport),
    screens: files.map(({ bytes, lightOnly }) => ({ bytes: bytes.length, lightOnly })),
  };
  const found: string[][] = JSON.parse(
    run(Buffer.concat([Buffer.from(`${JSON.stringify(head)}\n`), ...files.map(({ bytes }) => bytes)])),
  );
  return screens.flatMap(({ at, prefix }, i) =>
    found[i].length
      ? [
          {
            file: at.file,
            line: at.line,
            column: at.column,
            id: 'first-screen-empty',
            message: emptyScreenMessage(target, found[i], prefix),
          },
        ]
      : [],
  );
}
