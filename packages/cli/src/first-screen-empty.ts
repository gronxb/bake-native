// The build's check for an empty first screen (first-screen-empty): `bake-css-lint --first-screen`
// says for every baked screen whether it shows anything in light and in dark mode. The rule is in
// Rust (bake-core first_screen.rs), because only the engine knows the resolved colors and layout.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeBaked } from '@bake-native/core/host';
import type { BuildFinding } from './build-checks.ts';
import { frameCss } from './build-frames.ts';
import type { NativePreviews } from './build-preview.ts';
import type { SourceLocation } from './first-screen-report.ts';
import { execTool } from './tool-run.ts';
import { nativeTool } from './toolchain.ts';

/** One baked screen. */
export interface FirstScreen {
  /** The screen's name, '' for the screen of an app without named ones, or '__notFound'. */
  name: string;
  /** Its component. */
  at: SourceLocation;
  /** `firstScreen: 'empty'`: it shows nothing on purpose. */
  empty: boolean;
  /** It has a view of the app's own, which a device attaches only after the first frame. */
  ownView: boolean;
}

/** What the tool says about one screen: whether it shows anything in each color scheme. */
export interface Shown {
  light: boolean;
  dark: boolean;
}

const CONFIG = 'bake.config.ts';
const DEFAULT_GUIDE = 'Render visible text or a painted shape on the initial screen.';
const OWN_VIEW_GUIDE =
  ' App-owned native views attach after adoption. Render deterministic text or inline <svg> until the view is ready.';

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
  return names.map((name, i) => {
    const shown = Array.isArray(answer) ? answer[i] : undefined;
    if (shown?.name !== name || typeof shown.light !== 'boolean' || typeof shown.dark !== 'boolean')
      throw new Error(
        `bake-css-lint --first-screen gave no answer for ${name ? `screen "${name}"` : 'the first screen'}, ` +
          `so the build cannot tell whether it is empty. Reinstall bake-native, or rebuild the tool named by BAKE_CSS_LINT.`,
      );
    return { light: shown.light, dark: shown.dark };
  });
}

/** The findings for `screens`: an empty one, and one marked empty that shows something. */
export function firstScreenFindings(
  screens: readonly FirstScreen[],
  shown: readonly Shown[],
  { size: [width, height], guide = DEFAULT_GUIDE }: { size: readonly number[]; guide?: string },
): BuildFinding[] {
  return screens.flatMap((screen, i) => {
    const { light, dark } = shown[i];
    const schemes = [...(light ? [] : ['light']), ...(dark ? [] : ['dark'])];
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
    const optOut =
      screen.name === '__notFound' ? '' : `\nIf this screen is empty on purpose, set firstScreen: 'empty' on it.`;
    return finding(
      `no visible first frame at ${width}×${height} in ${schemes.join(' and ')} mode.\n${guide}${screen.ownView ? OWN_VIEW_GUIDE : ''}` +
        ` If the content comes from data, render a loading text or skeleton until it arrives.${optOut}`,
    );
  });
}

/** Whether the previewed tree has a view the app itself registered (custom_view.rs: ids from 1000). */
function hasOwnView(node: any): boolean {
  return node?.customTypeId >= 1000 || Boolean(node?.children?.some(hasOwnView));
}

/** `firstScreen` settings that cannot apply. `appSetting`: the one at the top level of bake.config.ts. */
function misplacedSettings({ declaredScreens, preview, places }: NativePreviews, appSetting: boolean): BuildFinding[] {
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
    if (bake === false && firstScreen)
      out.push({
        ...(places.get(name) ?? { file: preview.file, line: 1, column: 1 }),
        id: 'first-screen-empty',
        message: `${screenPrefix(name)}bake: false leaves this screen without a first screen, so firstScreen: 'empty' has no effect. Remove one of them.`,
      });
  }
  return out;
}

/** Checks every baked screen of a build with one run of the tool. */
export function checkFirstScreens(
  previews: NativePreviews,
  { css, guide, appSetting }: { css: string; guide?: string; appSetting: boolean },
): BuildFinding[] {
  const { preview, declaredScreens, screenPreviews, notFoundPreview, places, vp } = previews;
  const misplaced = misplacedSettings(previews, appSetting);
  const baked: { name: string; preview: typeof preview; empty: boolean }[] = declaredScreens
    ? declaredScreens.entries
        .filter((s) => s.bake !== false)
        .map((s) => ({ name: s.name, preview: screenPreviews.get(s.name)!, empty: s.firstScreen === 'empty' }))
    : [{ name: '', preview, empty: appSetting }];
  if (notFoundPreview) baked.push({ name: '__notFound', preview: notFoundPreview, empty: false });
  if (!baked.length) return misplaced;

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
    const output = execTool(nativeTool('bake-css-lint'), ['--first-screen'], {
      input: JSON.stringify({ width, height, screens }),
    });
    const shown = parseShown(
      output,
      baked.map((s) => s.name),
    );
    const checked = baked.map((s) => ({
      name: s.name,
      at: places.get(s.name) ?? { file: s.preview.file, line: 1, column: 1 },
      empty: s.empty,
      ownView: hasOwnView(s.preview.mockBn._root),
    }));
    return [...misplaced, ...firstScreenFindings(checked, shown, { size: vp, guide })];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
