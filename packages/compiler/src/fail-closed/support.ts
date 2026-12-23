// Shared support metadata, system modules, view elements, and inline SVG CSS rules.
import { checkElement as checkHostElement, issue } from '@bake-native/core/host';
import { parseSync } from '@tsrx/oxc/parser';
import { walkAst } from './ast-utils.ts';
import { readCoreJson } from '../package-root.ts';

/** Check the authored type before a renderer can discard it when lowering an input. */
export function checkElement(tag: string, props: [string, string | null][], handlers: string[], target?: string) {
  if (tag === 'input') {
    const type = props.find(([name]) => name === 'type');
    if (type && type[1] !== 'text') {
      const value = typeof type[1] === 'string' ? type[1].toLowerCase() : 'dynamic';
      const instead =
        value === 'checkbox'
          ? '<switch value onValueChange>'
          : value === 'range'
            ? '<slider value onValueChange>'
            : value === 'password'
              ? '<TextInput secureTextEntry>'
              : '<TextInput> with keyboardType for text, or a dedicated control';
      return [{ id: 'element-input', subject: 'input', message: 'type=' + value + ' unsupported -> ' + instead }];
    }
  }
  return checkHostElement(tag, props, handlers, target);
}

export const SUPPORT: any = /* @__PURE__ */ readCoreJson('src/native-support.json');

/** Lint shared source before web lowering introduces DOM tags for the primitives themselves. */
export function htmlSourceIssues(file: string, source: string, intrinsic?: (opening: any) => string | undefined) {
  const findings: { file: string; line: number; column: number; id: string; subject: string; message: string }[] = [];
  if (!source.includes('<') || /\.web\.[^.]+$/.test(file)) return findings;
  const parsed = parseSync(file, source);
  if (parsed.errors.length) return findings; // The renderer reports syntax errors.
  walkAst(parsed.program, (node) => {
    if (node.type !== 'JSXOpeningElement' || node.name.type !== 'JSXIdentifier') return;
    const tag = node.name.name;
    const entry = SUPPORT.elements.unsupported[tag];
    if (!Object.hasOwn(SUPPORT.elements.unsupported, tag) || entry.svg || tag.startsWith('bake-')) return;
    const type = tag === 'input' && node.attributes.find((a: any) => a.name?.name === 'type');
    const value = type && (type.value?.expression ?? type.value)?.value;
    if (intrinsic?.(node) && (!type || value === 'text')) return;
    const [issue] = checkElement(tag, type ? [['type', value ?? null]] : [], [], 'web');
    const before = source.slice(0, node.start);
    findings.push({ file, line: before.split('\n').length, column: node.start - before.lastIndexOf('\n'), ...issue });
  });
  return findings;
}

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
  // A file no renderer lowered keeps <text> as written: the primitive, not SVG text.
  if (!inSvg && tag === 'text') {
    return [
      issue(
        'element-unknown',
        tag,
        '<text> as a plain element',
        null,
        'its package does not declare the renderer, so the tag did not become the Text primitive',
        'list the renderer package (@bake-native/<renderer>) in the peerDependencies of the package that contains the tag',
      ),
    ];
  }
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
