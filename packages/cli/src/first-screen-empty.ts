// The build's check for an empty first screen (first-screen-empty): `bake-css-lint --first-screen`
// says for every baked screen whether it shows anything in light and in dark mode, and what is
// there but does not count. The rule is in
// Rust (bake-core first_screen.rs), because only the engine knows the resolved colors and layout.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeBaked } from '@bake-native/core/host';
import type { BuildFinding } from './build-checks.ts';
import type { BakeFirstScreen } from './config.ts';
import { frameCss } from './build-frames.ts';
import type { NativePreviews } from './build-preview.ts';
import type { SourceLocation } from './first-screen-report.ts';
import { execTool, ToolError } from './tool-run.ts';
import { nativeTool } from './toolchain.ts';

/** One baked screen. */
export interface FirstScreen {
  /** The screen's name, '' for the screen of an app without named ones, or '__notFound'. */
  name: string;
  /** Its component. */
  at: SourceLocation;
  /** `firstScreen: 'empty'`: it shows nothing on purpose. */
  empty: boolean;
}

/** Whether `setting` says that the first screen on `target` is empty. */
export const emptyOn = (setting: BakeFirstScreen | undefined, target: string): boolean =>
  setting === 'empty' || setting?.[target as keyof typeof setting] === 'empty';

/** What the tool can find on a screen that a device shows only after the first frame, or never. */
const LATER = {
  image: 'an image, which is decoded after the first frame',
  nativeView: "a native view of the app's own, which attaches after the first frame",
  webView: 'a WebView, which attaches after the first frame',
  video: 'a video, which starts after the first frame',
  canvas: 'a canvas, which is drawn after the first frame',
  svgText: 'SVG text, which is not drawn',
};
export type Later = keyof typeof LATER;

/** What the tool says about a screen in one color scheme. */
export interface Scheme {
  /** It shows something in the first frame. */
  visible: boolean;
  /** What is there, but does not count. */
  later: Later[];
}

/** What the tool says about one screen. */
export interface Shown {
  light: Scheme;
  dark: Scheme;
}

const CONFIG = 'bake.config.ts';
const DEFAULT_GUIDE = 'Render visible text or a painted shape on the initial screen.';
const BOX_GUIDE =
  'Give it, or the box around it, a background color that differs from the page. A box that fills the whole screen counts as the page.';
const OWN_VIEW_GUIDE =
  ' App-owned native views attach after adoption. Render deterministic text or inline <svg> until the view is ready.';
const DATA_GUIDE = ' If the content comes from data, render a loading text or skeleton until it arrives.';

/** The names `bake.config.ts` and the errors use for a screen, with what follows it. */
const screenPrefix = (name: string): string =>
  name === '__notFound' ? 'notFound screen: ' : name ? `screen "${name}": ` : '';

/**
 * The tool's answer, one entry per screen of `names` in the same order. An answer that leaves out
 * a screen or a color scheme stops the build: a screen the tool did not judge is not checked.
 */
export function parseShown(output: string, names: readonly string[]): Shown[] {
  let answer: any;
  try {
    answer = JSON.parse(output);
  } catch {}
  const isScheme = (s: any): s is Scheme =>
    typeof s?.visible === 'boolean' && Array.isArray(s.later) && s.later.every((l: string) => Object.hasOwn(LATER, l));
  return names.map((name, i) => {
    const shown = Array.isArray(answer) ? answer[i] : undefined;
    if (shown?.name !== name || !isScheme(shown.light) || !isScheme(shown.dark))
      throw new Error(
        `bake-css-lint --first-screen gave no answer for ${name ? `screen "${name}"` : 'the first screen'}, ` +
          `so the build cannot tell whether it is empty. Reinstall bake-native, or rebuild the tool named by BAKE_CSS_LINT.`,
      );
    return { light: shown.light, dark: shown.dark };
  });
}

/** Runs the tool. One from another release does not know the option: say so, and how to get the right one. */
function runTool(input: string): string {
  const tool = nativeTool('bake-css-lint');
  try {
    return execTool(tool, ['--first-screen'], { input });
  } catch (error) {
    if (error instanceof ToolError && error.stderr.includes('unknown argument'))
      throw new Error(oldToolMessage(tool, process.env.BAKE_CSS_LINT), { cause: error });
    throw error;
  }
}

/** `override`: BAKE_CSS_LINT, which names a tool of the user's own. */
export const oldToolMessage = (tool: string, override?: string): string =>
  `${tool} is from another release than this bake-native and cannot check the first screen, so the build stops. ` +
  (override
    ? 'BAKE_CSS_LINT names it: unset the variable to use the tool that comes with bake-native, or build the tool again from the same release.'
    : 'Install bake-native again, so that its @bake-native/toolchain-* package has the same version. In a source checkout, build the tool again: cargo build -p bake-css-lint in native/rust.');

/** The findings for `screens`: an empty one, and one marked empty that shows something. */
export function firstScreenFindings(
  screens: readonly FirstScreen[],
  shown: readonly Shown[],
  { size: [width, height], guide = DEFAULT_GUIDE }: { size: readonly number[]; guide?: string },
): BuildFinding[] {
  return screens.flatMap((screen, i) => {
    const { light, dark } = shown[i];
    const schemes = [...(light.visible ? [] : ['light']), ...(dark.visible ? [] : ['dark'])];
    const finding = (message: string) => [
      { ...screen.at, id: 'first-screen-empty', message: screenPrefix(screen.name) + message },
    ];
    if (screen.empty) {
      return schemes.length
        ? []
        : finding(
            `firstScreen: 'empty' is set, but the screen shows something at ${width}×${height}. Remove the setting.`,
          );
    }
    if (!schemes.length) return [];
    const later = [...new Set([light, dark].flatMap((s) => (s.visible ? [] : s.later)))];
    const only = later.length ? `: only ${later.map((l) => LATER[l]).join(', and ')}` : '';
    const ownView = later.includes('nativeView') || later.includes('webView');
    const ways = [
      ...(later.some((l) => l !== 'svgText') ? [BOX_GUIDE] : []),
      guide + (ownView ? OWN_VIEW_GUIDE : '') + DATA_GUIDE,
      ...(screen.name === '__notFound'
        ? []
        : [`If a blank start is intended, set firstScreen: 'empty' on this screen.`]),
    ];
    return finding(
      `no visible first frame at ${width}×${height} in ${schemes.join(' and ')} mode${only}.` +
        ways.map((way) => `\n- ${way}`).join(''),
    );
  });
}

/** `firstScreen` settings that cannot apply. `appSetting`: the one at the top level of bake.config.ts. */
function misplacedSettings(
  { declaredScreens, preview, places }: NativePreviews,
  appSetting: boolean,
  target: string,
): BuildFinding[] {
  const out: BuildFinding[] = [];
  if (appSetting && declaredScreens)
    out.push({
      file: CONFIG,
      line: 1,
      column: 1,
      id: 'first-screen-empty',
      message: `firstScreen: 'empty' in ${CONFIG} is for an app with one screen, and this app has ${declaredScreens.names.length} (${declaredScreens.names.join(', ')}). Set it on the screen that is empty.`,
    });
  for (const { name, bake, firstScreen } of declaredScreens?.entries ?? []) {
    if (bake === false && emptyOn(firstScreen, target))
      out.push({
        ...(places.get(name) ?? { file: preview.file, line: 1, column: 1 }),
        id: 'first-screen-empty',
        message: `${screenPrefix(name)}bake: false leaves this screen without a first screen, so firstScreen: 'empty' has no effect. Remove one of them.`,
      });
  }
  return out;
}

/** Every build error ends with its rule. */
const withRule = (findings: BuildFinding[]): BuildFinding[] =>
  findings.map((f) => ({ ...f, message: f.message.replace(/\.$/, ` (${f.id}).`) }));

/** Checks every baked screen of a build with one run of the tool. */
export function checkFirstScreens(
  previews: NativePreviews,
  { css, guide, target, ...options }: { css: string; guide?: string; target: string; appSetting?: BakeFirstScreen },
): BuildFinding[] {
  const { preview, declaredScreens, screenPreviews, notFoundPreview, places, vp } = previews;
  const appSetting = emptyOn(options.appSetting, target);
  const misplaced = misplacedSettings(previews, appSetting, target);
  const baked: { name: string; preview: typeof preview; empty: boolean }[] = declaredScreens
    ? declaredScreens.entries
        .filter((s) => s.bake !== false)
        .map((s) => ({ name: s.name, preview: screenPreviews.get(s.name)!, empty: emptyOn(s.firstScreen, target) }))
    : [{ name: '', preview, empty: appSetting }];
  if (notFoundPreview) baked.push({ name: '__notFound', preview: notFoundPreview, empty: false });
  if (!baked.length) return withRule(misplaced);

  const [width, height] = vp;
  const dir = mkdtempSync(join(tmpdir(), 'bake-first-screen-'));
  try {
    const screens = baked.map(({ name, preview: p }, i) => {
      const file = join(dir, `${i}.baked`);
      writeFileSync(
        file,
        encodeBaked(p.mockBn._root, {
          cssSource: frameCss(css, p.mockBn?._stats?.stylesheets ?? [], p.css),
          hbcIdentity: 0n,
          refWidth: width,
          refHeight: height,
        }),
      );
      return { name, file };
    });
    const output = runTool(JSON.stringify({ width, height, screens }));
    const shown = parseShown(
      output,
      baked.map((s) => s.name),
    );
    const checked = baked.map((s) => ({
      name: s.name,
      at: places.get(s.name) ?? { file: s.preview.file, line: 1, column: 1 },
      empty: s.empty,
    }));
    return withRule([...misplaced, ...firstScreenFindings(checked, shown, { size: vp, guide })]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
