// The ready-made parts (`@bake-native/<renderer>/ui`, `Switch`, `Slider`) and the cascade layer they are in.
// An app with layers names the layer's place: its reset is below the parts, its own classes above them.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PARTS_LAYER, partsOrder } from '@bake-native/compiler';
import { type BuildFinding, realpathOr } from './build-checks.ts';
import { coreSource as here } from './toolchain.js';

/** The look of `Switch` and `Slider`: every app loads it, after the control baseline. */
export const SWITCH_SLIDER_CSS = join(here, 'ui/switch-slider.css');
/** The other parts' look: loaded by the parts themselves. */
export const UI_CSS = join(here, 'ui/ui.css');
export const PART_STYLES = [SWITCH_SLIDER_CSS, UI_CSS];

/** `text` with its comments blanked, every other character where it was. */
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`\\])\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '));

const ESM =
  /\b(import|export)\s+(?!type\b)((?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\*(?:\s*as\s+[\w$]+)?))\s*from\s*['"]@bake-native\/([\w-]+)(\/ui)?['"]/g;
const WHOLE = /\bimport\s*(?:\(\s*)?['"](@bake-native\/(?:[\w-]+\/ui|core\/ui\.css))['"]/g;
const SWITCH_INPUT = /<input\b[^<]{0,600}?\brole=\{?\s*["']switch["']/;
// The renderers' own tags, which need no import. An SVG has a `<switch>` too.
const TAG = /<(switch|slider)(?=\s*(?:\/?>|[\w{]))/g;
const DRAWING = /<([sS]vg)\b[\s\S]*?<\/\1>/g;

/** What a part is called when the import does not name it. */
const SOME_PART = 'A ready-made part';

/** A part a module uses. `sheet`: the stylesheet with its look. */
interface UsedPart {
  name: string;
  sheet: string;
}

/** The parts the source of a module uses. */
export function partsUsedIn(source: string): UsedPart[] {
  const found: UsedPart[] = [];
  const input = /\brole=\{?\s*["']switch/.test(source);
  const tag = source.search(TAG) >= 0;
  if (!input && !tag && !source.includes('@bake-native/')) return found;
  const text = withoutComments(source);
  const add = (name: string, ui: boolean) =>
    found.push({ name: `\`${name}\``, sheet: ui && name !== 'Slider' ? UI_CSS : SWITCH_SLIDER_CSS });
  const part = (name: string, ui: boolean) =>
    ui ? /^[A-Z]/.test(name) && name !== 'TAB_ICONS' : name === 'Switch' || name === 'Slider';
  for (const [, keyword, clause, , ui] of text.matchAll(ESM)) {
    const space = /\*(?:\s*as\s+([\w$]+))?/.exec(clause);
    if (space) {
      if (space[1])
        for (const [, name] of text.matchAll(
          new RegExp(`(?<![\\w$.])${space[1].replaceAll('$', '\\$')}\\.([\\w$]+)`, 'g'),
        )) {
          if (part(name, !!ui)) add(name, !!ui);
        }
      else if (ui) found.push({ name: SOME_PART, sheet: UI_CSS });
      continue;
    }
    for (const entry of /\{([^}]*)\}/.exec(clause)![1].split(',')) {
      const [name, local = name] = entry.trim().split(/\s+as\s+/);
      if (/^type\s/.test(name) || !part(name, !!ui)) continue;
      // TypeScript leaves out an import nothing uses.
      const uses = text.match(new RegExp(`(?<![\\w$])${local.replaceAll('$', '\\$')}(?![\\w$])`, 'g'))!.length;
      if (keyword === 'export' || uses > 1) add(name, !!ui);
    }
  }
  for (const _ of text.matchAll(WHOLE)) found.push({ name: SOME_PART, sheet: UI_CSS });
  if (input && SWITCH_INPUT.test(text)) found.push({ name: '`<input role="switch">`', sheet: SWITCH_SLIDER_CSS });
  if (tag)
    for (const [, name] of text.replace(DRAWING, '').matchAll(TAG))
      found.push({ name: `\`<${name}>\``, sheet: SWITCH_SLIDER_CSS });
  return found;
}

/** Whether a file is in the package of a renderer that has the parts (`@bake-native/<renderer>/ui`): it loads
 *  their look itself, and an app uses them only by importing one. */
function providesParts(file: string): boolean {
  for (let dir = dirname(realpathOr(file)); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (!existsSync(manifest)) continue;
    const { name, exports } = JSON.parse(readFileSync(manifest, 'utf8'));
    return Boolean(name?.startsWith('@bake-native/') && exports?.['./ui']);
  }
  return false;
}

/** Installed packages do not change while `bake dev` runs. */
const installed = new Map<string, UsedPart[]>();
/** The names of the parts that the modules use and that have their look in the output. */
function usedParts(modules: Iterable<string>, has: (sheet: string) => boolean): string[] {
  const names = new Set<string>();
  for (const id of modules) {
    const file = id.split('?')[0];
    if (id.startsWith('\0') || !/\.(?:[cm]?[jt]sx?|tsrx)$/.test(file)) continue;
    const kept = /[\\/]node_modules[\\/]/.test(file);
    let found = kept ? installed.get(file) : undefined;
    if (!found) {
      try {
        found = partsUsedIn(readFileSync(file, 'utf8'));
        if (found.length && providesParts(file)) found = [];
      } catch {
        found = [];
      }
      if (kept) installed.set(file, found);
    }
    for (const { name, sheet } of found) if (has(sheet)) names.add(name);
  }
  if (names.size > 1) names.delete(SOME_PART);
  return [...names].sort((a, b) => a.localeCompare(b));
}

export const usesParts = (modules: Iterable<string>): boolean => usedParts(modules, () => true).length > 0;

const GENERAL = `@layer theme, base, ${PARTS_LAYER}, components, utilities;`;
/** The names Tailwind, shadcn and our starters give the layers below a component, and above it. */
const BELOW = ['theme', 'reset', 'preflight', 'base'];
const ABOVE = ['components', 'utilities'];

/** The app's own order with the parts' layer in its place, or null when that place is not known. */
export function withPartsLayer(names: string[]): string | null {
  const below = Math.max(...BELOW.map((name) => names.lastIndexOf(name)));
  const above = names.findIndex((name) => ABOVE.includes(name));
  if (above >= 0 && above < below) return null;
  const at = below >= 0 ? below + 1 : above;
  return at < 0 ? null : `@layer ${[...names.slice(0, at), PARTS_LAYER, ...names.slice(at)].join(', ')};`;
}

export interface PartsLayerCheck {
  root: string;
  postcss: any;
  native: boolean;
  /** The app's own stylesheets in the order they load, as they are bundled. */
  sheets: { path: string; css: string }[];
  /** The modules in the output. */
  modules: Iterable<string>;
  /** Whether one of PART_STYLES is in the output. */
  has(sheet: string): boolean;
}

/** Whether the app has layers and does not say where the parts' layer is. */
export const partsLayerMissing = ({
  postcss,
  sheets,
  native,
}: Pick<PartsLayerCheck, 'postcss' | 'sheets' | 'native'>) => {
  const order = partsOrder(
    postcss,
    sheets.map(({ css }) => css),
    native,
  );
  return order.layered && !(order.named && order.certain) ? order : null;
};

/** An app that has layers and uses a part says where the parts' layer is. */
export function partsLayerFinding(check: PartsLayerCheck): BuildFinding | null {
  const missing = partsLayerMissing(check);
  if (!missing) return null;
  const parts = usedParts(check.modules, check.has);
  if (!parts.length) return null;
  const { postcss, native, root } = check;
  const layered = check.sheets
    .map((sheet) => ({ ...sheet, order: partsOrder(postcss, [sheet.css], native) }))
    .filter(({ order }) => order.layered);
  const known = ({ order }: (typeof layered)[number]) =>
    order.names.some((n) => BELOW.includes(n) || ABOVE.includes(n));
  const sheet = layered.find(known) ?? layered[0];
  const written = readWritten(sheet.path);
  // Tailwind adds its own layer `properties`.
  const names = sheet.order.names.filter((name) => name !== 'properties' || /@layer[^;{]*\bproperties\b/.test(written));
  const line = missing.certain && !missing.named ? withPartsLayer(names) : null;
  const at = /@layer\b|@import\b[^;]*\blayer\b/i.exec(written);
  const before = written.slice(0, at?.index ?? 0).split('\n');
  const statement = at && /^@layer\s+[^;{]+;/.exec(written.slice(at.index))?.[0].replace(/\s+/g, ' ');
  const needs = `${parts.join(', ')} ${parts.length > 1 ? 'need' : 'needs'} the cascade layer \`${PARTS_LAYER}\``;
  const place = `after the layer with your reset and before the layers with your own classes`;
  return {
    file: relative(realpathOr(root), realpathOr(sheet.path)).replaceAll('\\', '/'),
    line: before.length,
    column: before.at(-1)!.length + 1,
    id: 'css-parts-layer',
    message: missing.named
      ? `${needs}, and its place in the order is not certain: a layer without a name, or one under a condition, comes before it. Write the whole order in one line at the top of this stylesheet, with \`${PARTS_LAYER}\` ${place}, for example \`${GENERAL}\` (css-parts-layer).`
      : `${needs}, and this app does not say where that layer is: a reset in one of the app's layers would remove the look. ${
          line
            ? `Write this line at the top of this stylesheet${statement ? `, in place of \`${statement}\`` : ''}: \`${line}\``
            : `The place cannot be read from the names of the app's layers. Write your order in one line at the top of this stylesheet, with \`${PARTS_LAYER}\` ${place}, for example \`${GENERAL}\``
        } (css-parts-layer).`,
  };
}

function readWritten(path: string): string {
  try {
    return readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  } catch {
    return '';
  }
}
