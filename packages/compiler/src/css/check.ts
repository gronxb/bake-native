// The fail-closed check of an app's stylesheets, for every target: `bake build`, `bake check`, the
// web build and the CSS reload of `bake dev`. It reads the CSS as the bundler has it, so a rule is
// checked however it got in (an `@import`, a package, a plugin), and reports it where it is written.
import type { lowerCss } from './lower.ts';
import { composedRule, sheetOrigin, type BundledSheet, type SheetPosition } from './sheet-origin.ts';
import { markSource } from './utils.ts';

/** CSS that is not a stylesheet of its own: a component's `<style>`, a style attribute. */
export interface OutsideCss {
  file: string;
  line: number;
  css: string;
}

/** The bundled stylesheet's name in the linter's input. */
export const LOWERED_CSS = 'app.css';

export interface StylesheetCheck {
  postcss: any;
  /** The stylesheet the app ships: every sheet after its source comment (`markSource`). */
  marked: string;
  sheets: BundledSheet[];
  /** The files of the sheets as they are written, when compiling them leaves declarations out. */
  written?: BundledSheet[];
  outside: OutsideCss[];
  /** `lowerCss` with the linter, which also reads `variables`. */
  lower: (marked: string, variables: OutsideCss[]) => ReturnType<typeof lowerCss>;
  /** `bake-css-lint` on several sources at once, so a variable of one is known in the others. */
  lint: (sources: OutsideCss[]) => any[];
  read: (path: string) => string | undefined;
  /** `path` as the errors name it. */
  display: (path: string) => string;
  /** The first use of a class in the app's modules. */
  use: (className: string) => { file: string; line: number; column: number } | null;
}

/**
 * Checks every stylesheet and returns the lowered one with the findings.
 *
 * `marked` is what ships, but a minifier, a plugin that runs last or tree shaking may have taken a
 * declaration out of it that the author still has to know about. A sheet that is not in `marked` as
 * it was bundled is therefore checked as it was bundled too.
 */
export function checkStylesheets(check: StylesheetCheck) {
  const { marked, sheets, written, outside, lower, lint } = check;
  const locate = findingLocator(check);
  // A variable set outside changes what the stylesheet's own rules mean.
  const variables = outside.filter((s) => /--[\w-]+\s*:/.test(s.css));
  const lowering = lower(marked, variables);
  const inspect = (list: BundledSheet[], extra: OutsideCss[]): { whole: boolean; findings: any[] } => {
    const parts = list.map((sheet) => markSource(sheet.name, sheet.css));
    const whole = parts.every((part) => marked.includes(part));
    const bundled = whole ? lowering : lower(parts.join('\n'), variables);
    if (!bundled.lowered)
      return { whole, findings: lint([...list.map(({ name, css }) => ({ file: name, line: 1, css })), ...extra]) };
    const together = extra.length ? lint([{ file: LOWERED_CSS, line: 1, css: bundled.css }, ...extra]) : [];
    return { whole, findings: [...bundled.findings, ...together.filter((d) => d.file !== LOWERED_CSS)] };
  };
  const { whole, findings } = inspect(written ?? sheets, outside);
  if (!whole) {
    // What only the shipped stylesheet has: a later plugin wrote it.
    const bundled = written ? inspect(sheets, []).findings : findings;
    const shipped = lowering.lowered
      ? lowering.findings
      : lint([{ file: LOWERED_CSS, line: 1, css: lowering.css }, ...variables]).filter((d) => d.file === LOWERED_CSS);
    const texts = new Map([...sheets, { name: LOWERED_CSS, css: lowering.css }].map(({ name, css }) => [name, css]));
    const place = placeOf(check.postcss, texts);
    const known = new Set(bundled.flatMap(place));
    const reported = new Set(findings.map(({ id }) => id));
    findings.push(
      ...(written ? bundled.filter(({ id }) => !reported.has(id)) : []),
      ...shipped.filter((d) => place(d).some((at) => !known.has(at))),
    );
  }
  return { lowering, findings: findings.map(locate) };
}

/**
 * What a finding is about: its rule, property and each selector it applies to. A minifier merges
 * rules and rewrites values, so lines and values do not tell two findings apart.
 */
function placeOf(postcss: any, texts: Map<string, string>) {
  return (d: any): string[] => {
    const css = texts.get(d.file);
    const node = d.selector === undefined && css !== undefined ? nodeAt(postcss, css, d.line, d.column) : null;
    const selector: string = d.selector ?? (node?.type === 'decl' ? node.parent : node)?.selector ?? '';
    const property = /^`([^`:]+)/.exec(d.message)?.[1] ?? '';
    return postcss.list
      .comma(selector || '-')
      .map((one: string) => `${d.id} ${property} ${one.replace(/\s+/g, ' ').replace(/ ?([>+~]) ?/g, '$1')}`);
  };
}

/** A finding in a bundled sheet, at the place its CSS is written. */
function findingLocator({ postcss, sheets, written: files = [], outside, read, display, use }: StylesheetCheck) {
  const byName = new Map([...sheets, ...files].map((sheet) => [sheet.name, sheet]));
  const origins = new Map<BundledSheet, ReturnType<typeof sheetOrigin>>();
  const place = ({ path, line, column }: SheetPosition) => ({ file: display(path), line, column });
  // `webOnly`: the one css.webOnly entry that works, when neither the property nor the declaration does.
  return ({ selector, webOnly, ...d }: any) => {
    if (d.file === null) return { ...d, file: LOWERED_CSS };
    const sheet = byName.get(d.file);
    if (!sheet) {
      const at = ({ file, line, css }: OutsideCss) =>
        file === d.file && line <= d.line && d.line < line + css.split('\n').length;
      const css = outside.find(at);
      return css
        ? { ...d, message: d.message + settingRule(postcss, css.css, { ...d, line: d.line - css.line + 1 }) }
        : d;
    }
    if (!origins.has(sheet)) origins.set(sheet, sheetOrigin(sheet, read));
    const written = origins.get(sheet)!(d.line, d.column);
    if (written) {
      const at = place(written);
      const message = d.message + settingRule(postcss, sheet.css, d);
      return {
        ...d,
        ...at,
        message: at.file.includes('node_modules/') ? `${message} ${webOnlyHint(d.kind, webOnly)}` : message,
      };
    }
    const node = nodeAt(postcss, sheet.css, d.line, d.column);
    const rule = node?.type === 'decl' ? node.parent : node;
    selector ??= rule?.selector;
    const composed =
      selector && composedRule(postcss, sheet, { selector, ...(node?.type === 'decl' && { prop: node.prop }) }, read);
    if (composed) {
      const file = display(composed.from) + (composed.line ? `:${composed.line}` : '');
      return { ...d, ...place(composed.at), message: `${d.message} This \`composes\` takes the rule from ${file}.` };
    }
    const name = classOf(selector);
    const entry = display(sheet.path);
    return {
      ...d,
      ...((name && use(name)) || { file: entry, line: d.line, column: d.column }),
      message: `${d.message} ${name ? `The class \`${name}\` generates this CSS` : 'A build step generates this CSS'} (${entry}, line ${d.line} after bundling). ${webOnlyHint(d.kind, webOnly)}`,
    };
  };
}

/** Names the rule with a class that gives a `filter`'s variable its value: the class is what an app uses. */
function settingRule(postcss: any, css: string, { id, line, column }: any): string {
  if (id !== 'css-filter-function') return '';
  const node = nodeAt(postcss, css, line, column);
  const selector = node?.type === 'decl' && node.prop.startsWith('--') && node.parent.selector;
  return selector && classOf(selector) ? ` The rule \`${selector.replace(/\s+/g, ' ')}\` sets it.` : '';
}

function webOnlyHint(kind: string, line?: string): string {
  const leaveOut = 'To leave it out on the native targets that cannot draw it,';
  if (line) return `${leaveOut} add this line to css.webOnly in bake.config.ts: \`'${line}',\``;
  const entry =
    kind === 'property' || kind === 'value'
      ? 'the property or the declaration'
      : kind === 'at-rule'
        ? 'the at-rule'
        : 'the pseudo-class or pseudo-element';
  return `${leaveOut} list ${entry} under css.webOnly in bake.config.ts.`;
}

/** The first class of a selector, unescaped. */
function classOf(selector?: string): string | undefined {
  const escaped = /\.((?:\\[0-9a-f]{1,6}\s?|\\.|[\w-])+)/i.exec(selector ?? '')?.[1];
  return escaped?.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex: string | undefined, char: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : char,
  );
}

/** The innermost node of `css` that starts at or before a position. */
function nodeAt(postcss: any, css: string, line: number, column: number): any {
  let found: any = null;
  postcss.parse(css).walk((node: any) => {
    const { start } = node.source;
    if (start.line > line || (start.line === line && start.column > column)) return false;
    found = node;
  });
  return found;
}
