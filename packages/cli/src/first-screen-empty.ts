// The rule `first-screen-empty`: the core looks whether anything in a baked first screen can draw, on any device.
import { encodeBaked } from '@bake-native/core/host';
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
  /** `unbakeWay` of this screen. */
  unbake?: string;
}

/** How this screen can start without a baked first screen; undefined when it cannot. */
export function unbakeWay(screen: {
  /** `screens` of bake.config.ts names it. */
  declared: boolean;
  /** It is a route of createRouter(). */
  route: boolean;
  /** The app has a router. */
  router: boolean;
  /** React, and Octane in Strong mode: the app itself is always baked. */
  strong: boolean;
}): string | undefined {
  if (screen.declared) return 'bake: false for this screen in screens of bake.config.ts';
  if (screen.route) return 'bake: false for this route in createRouter()';
  return screen.router || screen.strong ? undefined : 'bake: false in bake.config.ts';
}

export function emptyScreenMessage(target: string, { prefix, unbake }: Pick<BakedScreen, 'prefix' | 'unbake'>): string {
  return (
    `${prefix}no visible first frame on ${target}: until JavaScript has run, the app shows one empty color. ` +
    'The first render needs visible text outside SVG, a field, an image, a native view, a box in another color than ' +
    'the page, or an SVG shape. ' +
    'fix: show something at once, for example text in the Suspense fallback (React) or the @pending branch (Octane)' +
    `${unbake ? `, or set ${unbake}` : ''}. ` +
    'If the screen is empty on purpose, set allowEmptyFirstScreen: true in bake.config.ts (first-screen-empty).'
  );
}

/** One error for each of these baked first screens that certainly shows nothing, whatever the device. */
export function emptyFirstScreens(
  baked: readonly BakedScreen[],
  target: string,
  run = (input: Buffer) => execTool(nativeTool('bake-css-lint'), ['--first-screens'], { input }),
): BuildFinding[] {
  // A render that asked for the color scheme made this tree for light mode alone. In dark mode it can make another.
  const screens = baked.filter(({ preview }) => !preview.mockBn._stats.readsColorScheme);
  if (!screens.length) return [];
  // The screens of an app share most stylesheets, so the tool gets and reads each one once.
  const sheets = new Map<string, number>();
  const files: Uint8Array[] = [];
  const sizes = screens.map(({ preview: { mockBn, css } }) => {
    const sheet = frameCss(css, mockBn._stats.stylesheets ?? []);
    if (!sheets.has(sheet)) sheets.set(sheet, sheets.size);
    const file = encodeBaked(mockBn._root);
    files.push(file);
    return [file.length, sheets.get(sheet)];
  });
  const css = [...sheets.keys()].map((sheet) => Buffer.from(sheet));
  const line = JSON.stringify([css.map((sheet) => sheet.length), sizes]);
  const empty: boolean[] = JSON.parse(run(Buffer.concat([Buffer.from(`${line}\n`), ...css, ...files])));
  return screens
    .filter((_, i) => empty[i])
    .map(({ at, prefix, unbake }) => ({
      file: at.file,
      line: at.line,
      column: at.column,
      id: 'first-screen-empty',
      message: emptyScreenMessage(target, { prefix, unbake }),
    }));
}
