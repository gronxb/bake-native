import { parseSync } from '@bake-native/compiler';
import { migrationDefaults } from './migrate-defaults.ts';

type Edit = { start: number; end: number; text: string };
type Match = { tag: string; content: boolean; primary: boolean };
type Rule = { selector: string; start: number; end: number; body: number; declarations: string };

function rulesOf(style: any, offset: number): Rule[] {
  const rules: Rule[] = [];
  for (const rule of style?.children[0]?.children ?? []) {
    if (rule.type !== 'Rule') continue;
    rules.push({
      selector: style.css.slice(rule.prelude.start, rule.prelude.end),
      start: offset + rule.prelude.start,
      end: offset + rule.end,
      body: offset + rule.block.start + 1,
      declarations: style.css.slice(rule.block.start + 1, rule.block.end - 1),
    });
  }
  return rules;
}

// Use the same CSS parser and offsets as a scoped style. An external sheet
// is eligible only when the CLI can associate it with one source file.
export function externalRules(css: string) {
  const { program, errors } = parseSync('Style.tsrx', 'function Style() @{ <view><style>' + css + '</style></view> }');
  if (errors.length) return [];
  const fn: any = program?.body[0];
  const style = fn?.body.render.children[0];
  return style?.css === css ? rulesOf(style, 0) : [];
}

function classNames(node: any): string[] {
  const attr = node.openingElement.attributes.find((a: any) => ['class', 'className'].includes(a.name?.name));
  const value = attr?.value?.expression ?? attr?.value;
  const names = (v: any) =>
    typeof v?.value === 'string'
      ? v.value
          .trim()
          .split(/\s+/)
          .map((s: string) => '.' + s)
      : [];
  if (value?.type === 'ConditionalExpression') {
    const other = names(value.alternate);
    return names(value.consequent).filter((name: string) => other.includes(name));
  }
  return names(value);
}

export function scopedRules(render: any): Rule[] {
  return (render?.children ?? []).flatMap((node: any) =>
    node.type === 'JSXStyleElement' ? rulesOf(node, node.openingElement.end) : [],
  );
}

export function scopedCss(render: any): string {
  return (render?.children ?? [])
    .filter((node: any) => node.type === 'JSXStyleElement' && typeof node.css === 'string')
    .map((node: any) => node.css)
    .join('\n');
}

function elements(node: any) {
  return node.children.filter((child: any) => child.type !== 'JSXText' || child.value.trim());
}

function onlyDivs(node: any): boolean {
  return elements(node).every((child: any) => child.openingElement?.name.name === 'div' && onlyDivs(child));
}

export class Appearance {
  rules: Rule[];
  classes = new Map<string, Match | null>();
  selectors = new Map<string, string | null>();
  resetParagraphs = new Set<string>();
  listItems = new Set<object>();
  spans = new Set<object>();

  borderBoxReset: boolean;

  constructor(rules: Rule[], inheritedReset = false) {
    this.rules = rules;
    this.borderBoxReset =
      inheritedReset || rules.some((rule) => rule.selector === '*' && /\bbox-sizing\s*:/.test(rule.declarations));
  }

  sizes(node: any, dimension: string) {
    const names = classNames(node);
    const property = new RegExp('(?:^|;)\\s*' + dimension + '\\s*:', 'i');
    return this.rules.some((rule) => names.includes(rule.selector) && property.test(rule.declarations));
  }

  flex(node: any) {
    const names = classNames(node);
    return this.rules.some(
      (rule) =>
        rule.selector.split(/\s*,\s*/).some((name) => names.includes(name)) &&
        /(?:^|;)\s*display\s*:\s*flex\s*(?:;|$)/.test(rule.declarations),
    );
  }

  markerless(node: any) {
    const names = classNames(node);
    return this.rules.some(
      (rule) =>
        (names.includes(rule.selector) || rule.selector.split(/\s*,\s*/).includes(node.openingElement.name.name)) &&
        /(?:^|;)\s*list-style(?:-type)?\s*:\s*none\s*(?:;|$)/.test(rule.declarations),
    );
  }

  record(node: any, tag: string) {
    const children = elements(node);
    if (tag === 'ul' || tag === 'ol') for (const child of children) this.listItems.add(child);
    if (children.length === 1 && children[0].openingElement?.name.name === 'span') this.spans.add(children[0]);
    for (const [index, name] of classNames(node).entries()) {
      const prev = this.classes.get(name);
      const content = !!prev?.content || children.length > 0;
      const primary = index === 0 || !!prev?.primary;
      this.classes.set(name, prev === null || (prev && prev.tag !== tag) ? null : { tag, content, primary });
      // A universal selector is safe only on a closed, homogeneous subtree.
      for (const { selector, declarations } of this.rules) {
        if (!selector.startsWith(name + ' ')) continue;
        const suffix = selector.slice(name.length);
        let replacement: string | null = null;
        if (children.length && /^( div)+$/.test(suffix) && onlyDivs(node)) {
          replacement = name + suffix.replaceAll(' div', ' *');
        } else if (
          children.length &&
          /^( div)+$/.test(suffix) &&
          children.every((child: any) => child.openingElement?.name.name === 'section' && elements(child).length === 0)
        ) {
          // The converted section would otherwise acquire a previously unmatched div rule.
          replacement = '';
        } else if (
          suffix === ' p' &&
          children.length &&
          children.every((c: any) => c.openingElement?.name.name === 'p')
        ) {
          replacement = name + ' > *';
          if (/\bmargin\s*:/.test(declarations))
            for (const child of children) for (const cls of classNames(child)) this.resetParagraphs.add(cls);
        }
        if (this.selectors.has(selector) && this.selectors.get(selector) !== replacement) replacement = null;
        this.selectors.set(selector, replacement);
      }
    }
  }

  isParagraphReset(node: any): boolean {
    const names = classNames(node);
    if (names.some((name) => this.resetParagraphs.has(name))) return true;
    return this.rules.some(
      (rule) =>
        rule.selector.split(/\s*,\s*/).includes('p') && /(?:^|;)\s*margin\s*:\s*0\s*(?:;|$)/.test(rule.declarations),
    );
  }

  coveredFor(node: any, tag: string): Set<string> {
    const covered = new Set<string>();
    const names = classNames(node);
    if (!names.length || !this.rules.length) return covered;
    const ownsRule = this.rules.some((rule) => {
      const selectors = rule.selector.split(/\s*,\s*/);
      return (
        selectors.some((sel) => names.includes(sel)) && selectors.every((sel) => this.classes.get(sel)?.tag === tag)
      );
    });
    if (!ownsRule) return covered;
    covered.add('flexDirection');
    if (tag === 'button') {
      for (const key of [
        'fontSize',
        'paddingTop',
        'paddingBottom',
        'paddingLeft',
        'paddingRight',
        'borderWidth',
        'borderStyle',
        'borderColor',
        'borderRadius',
        'backgroundColor',
        'textAlign',
        'alignItems',
        'justifyContent',
        'alignSelf',
        'width',
      ]) {
        covered.add(key);
      }
    } else if (/^h[1-6]$/.test(tag)) {
      covered.add('fontWeight').add('fontSize').add('marginTop').add('marginBottom');
    } else if (tag === 'p') {
      covered.add('marginTop').add('marginBottom');
    } else if (tag === 'input' || tag === 'textarea') {
      covered.add('boxSizing');
    }
    return covered;
  }

  edits() {
    const edits: Edit[] = [];
    const seen = new Set<string>();
    const reset = this.rules.some(
      (rule) =>
        rule.selector.split(/\s*,\s*/).includes('p') && /(?:^|;)\s*margin\s*:\s*0\s*(?:;|$)/.test(rule.declarations),
    );
    for (const { selector, start, end, body, declarations } of this.rules) {
      const replacement = this.selectors.get(selector);
      if (replacement === '') edits.push({ start, end, text: '' });
      if (replacement) edits.push({ start, end: start + selector.length, text: replacement });
      const names = selector.split(/\s*,\s*/);
      const matches = names.map((name) => this.classes.get(name));
      const match = matches[0];
      if (matches.some((item) => item?.tag !== match?.tag)) continue;
      const list =
        match?.tag === 'ul' ||
        match?.tag === 'ol' ||
        (names.every((name) => name === 'ul' || name === 'ol') &&
          [...this.classes.values()].some((cls) => cls && names.some((name) => name === cls.tag)));
      if (list) {
        const marker = /(?:^|(?<=;))\s*list-style(?:-type)?\s*:\s*none\s*(?:;|$)/.exec(declarations);
        if (marker) {
          const pos = body + marker.index;
          edits.push({ start: pos, end: pos + marker[0].length, text: '' });
        }
      }
      if (!match || seen.has(selector)) continue;
      seen.add(selector);
      const authored = this.rules
        .filter((rule) => rule.selector === selector)
        .map((rule) => rule.declarations)
        .join(';');
      const defaults = migratedDefaults(
        match,
        authored,
        reset || this.resetParagraphs.has(selector),
        this.borderBoxReset,
      );
      if (defaults) edits.unshift({ start: body, end: body, text: ' ' + defaults });
    }
    return edits;
  }
}

// Insert defaults before authored declarations so overrides keep control.
function migratedDefaults({ tag, content, primary }: Match, declarations: string, reset: boolean, sizing: boolean) {
  const has = (property: string) => new RegExp('(?:^|;)\\s*(?:' + property + ')\\s*:', 'i').test(declarations);
  const defaults: string[] = [];
  const add = (key: string, value: string) => {
    if (!has(key)) defaults.push(key + ': ' + value + ';');
  };
  const flexMatch = /(?:^|;)\s*display\s*:\s*((?:inline-)?flex)\s*(?:;|$)/i.exec(declarations);
  const shared = migrationDefaults(tag, {
    preflight: reset,
    display: flexMatch?.[1]?.toLowerCase(),
  });
  if (tag === 'button' || tag === 'input' || tag === 'textarea') {
    if (primary) {
      if (tag === 'button') add('display', 'inline-block');
      if (!has('font')) {
        add('font-size', String(shared.fontSize ?? '0.875em'));
        add('line-height', 'normal');
      }
      if (tag === 'button') add('text-align', String(shared.textAlign ?? 'center'));
      else add('color', 'inherit');
      if (!has('background'))
        add(
          'background-color',
          tag === 'button' ? String(shared.backgroundColor ?? 'rgba(127, 127, 127, 0.16)') : 'transparent',
        );
      if (!has('border-(width|color|style)'))
        add('border', '1px solid ' + String(shared.borderColor ?? 'rgba(127, 127, 127, 0.32)'));
      add('border-radius', String(shared.borderRadius ?? 6) + 'px');
      if (!has('padding-\\w+')) add('padding', tag === 'button' ? '4px 12px' : '4px 8px');
      if (tag !== 'button') add('margin', '0');
    }
  } else if (/^h[1-6]$/.test(tag)) {
    if (primary && !has('font')) {
      if (shared.fontWeight) add('font-weight', String(shared.fontWeight));
    }
  } else if (tag === 'p') {
    if (primary && !reset && !has('margin[-\\w]*') && shared.marginTop) add('margin', shared.marginTop + ' 0');
  } else {
    if (primary && content) add('display', 'block');
    if (!sizing && has('width|height') && has('border|border-width|padding')) add('box-sizing', 'content-box');
  }
  if (shared.flexDirection && !has('flex-flow')) add('flex-direction', String(shared.flexDirection));
  return defaults.join(' ');
}
