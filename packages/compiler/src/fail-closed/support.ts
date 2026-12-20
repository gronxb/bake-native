// Shared support metadata, system modules, view elements, and inline SVG CSS rules.
import { checkElement, issue } from '@bake-native/core/host';
import { readCoreJson } from '../package-root.ts';

export { checkElement };

export const SUPPORT: any = /* @__PURE__ */ readCoreJson('src/native-support.json');

/** The framework units of the system modules (keyed by their old subpath, @bake-native/octane/clipboard, ...) in native-support.json. */
export const SYSTEM_MODULES: Record<string, any> = /* @__PURE__ */ (() =>
  Object.fromEntries(Object.entries(SUPPORT.modules ?? {}).filter(([k]) => !k.startsWith('$'))))();

/** The finding for a native bundle that keeps system module `spec` on `target`, or null when that target's host implements it. */
export function moduleIssue(spec: string, target: string): any {
  const entry = SYSTEM_MODULES[spec];
  if (!entry || entry.targets.includes(target)) return null;
  return issue(entry.id, spec, `\`${spec}\` on ${target}`, entry);
}

/** The 1-based line of the import of `spec` in a source text (1 when not found). */
export function importLine(text: string | null | undefined, spec: string): number {
  const at = (text ?? '').search(new RegExp(`(['"])${spec.replace(/[/\\-]/g, '\\$&')}\\1`));
  return at < 0 ? 1 : text!.slice(0, at).split('\n').length;
}

/** Built-in view tags whose use links their native implementation. */
export const VIEW_ELEMENTS: Set<string> = /* @__PURE__ */ (() =>
  new Set(
    Object.values(SUPPORT.views ?? {})
      .map((v: any) => v?.element)
      .filter((e: any): e is string => typeof e === 'string'),
  ))();

export function nativeMarkupIssues(
  tag: string,
  props: [string, string | null][],
  handlers: string[],
  target: string,
  inSvg = false,
): any[] {
  if (!inSvg && tag !== 'svg' && SUPPORT.elements.supported[tag]?.svg) {
    return [
      issue(
        'element-svg-context',
        tag,
        '<' + tag + '>',
        null,
        'SVG descendants require an enclosing <svg>',
        'place the element inside <svg>',
      ),
    ];
  }
  return checkElement(tag, props, handlers, target);
}

/** CSS properties in `css` (a rule or a style value) that inline SVG does not draw, on
 *  an SVG element `tag` (same message as bake_document::native_support::check_svg). */
export function svgCssIssues(css: string, tag: string): any[] {
  const out: any[] = [];
  const body = css.includes('{') ? css.slice(css.indexOf('{') + 1, css.lastIndexOf('}')) : css;
  for (const decl of body.split(';')) {
    const name = decl.split(':')[0]?.trim().toLowerCase();
    // No-effect values (a reset's `transition: none`) lose nothing (bake_svg::no_op).
    const value = decl
      .slice(decl.indexOf(':') + 1)
      .replace(/!important/i, '')
      .trim()
      .toLowerCase();
    if (['none', 'normal', 'auto', 'initial', 'unset', 'inherit', 'revert', 'revert-layer'].includes(value)) continue;
    if (name && SUPPORT.svg.unsupportedCss.includes(name) && !out.some((i) => i.subject === name)) {
      out.push(
        issue(
          'svg-css',
          name,
          `the CSS property \`${name}\` on SVG <${tag}>`,
          null,
          'inline SVG does not draw it',
          'SVG attributes and properties the renderer draws (see the support list)',
        ),
      );
    }
  }
  return out;
}
