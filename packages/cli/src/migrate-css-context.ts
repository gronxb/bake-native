import { createRequire } from 'node:module';
import { vitePostcss } from '@bake-native/bundler-vite';
import { flexUtility } from './migrate-defaults.ts';

let cachedSelectorParser: ((processor: (root: any) => void) => { processSync(selector: string): string }) | undefined;
function selectorParser(processor: (root: any) => void) {
  cachedSelectorParser ??= createRequire(import.meta.resolve('@bake-native/compiler/package.json'))(
    'postcss-selector-parser',
  );
  return cachedSelectorParser!(processor);
}

export interface SimpleCssRule {
  selectorType: 'universal' | 'tag' | 'class';
  value: string;
  declarations: Map<string, string>;
  fromWritable: boolean;
}

export interface UncertainCssRule {
  tags: Set<string>;
  classes: Set<string>;
  attrs: Set<string>;
  ids: Set<string>;
  universal: boolean;
  props: Set<string>;
  hasApply: boolean;
  isConditional: boolean;
  isSimpleMediaClass: boolean;
  mediaClassName?: string;
  mediaDisplay?: string;
  isWritableAppearancePReset: boolean;
  reason: string;
}

export interface CssContext {
  parseError?: string;
  preflight: boolean;
  hasTailwind: boolean;
  tailwindPrefix?: string;
  hasAnyRules: boolean;
  rules: SimpleCssRule[];
  uncertainRules: UncertainCssRule[];
  knownClasses: Set<string>;
  buttonChromeReset: boolean;
  headingReset: boolean;
  paragraphReset: boolean;
}

export interface TailwindTokenEffect {
  display?: string;
  responsiveFlexVariant?: 'flex' | 'direction';
  authored: string[];
  alignItems?: string;
  isTailwind: boolean;
  uncertainReason?: string;
}

export const LAYOUT_RELEVANT_KEYS = new Set([
  'all',
  'display',
  'flex',
  'flexDirection',
  'flexFlow',
  'flexShrink',
  'alignItems',
  'justifyContent',
  'alignContent',
  'alignSelf',
  'width',
  'minWidth',
  'minHeight',
  'position',
  'boxSizing',
]);

export const ALL_RELEVANT_KEYS = new Set([
  ...LAYOUT_RELEVANT_KEYS,
  'textAlign',
  'font',
  'fontSize',
  'fontWeight',
  'padding',
  'paddingVertical',
  'paddingHorizontal',
  'paddingBlock',
  'paddingInline',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'margin',
  'marginVertical',
  'marginHorizontal',
  'marginBlock',
  'marginInline',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'border',
  'borderWidth',
  'borderStyle',
  'borderColor',
  'borderRadius',
  'background',
  'backgroundColor',
  'appearance',
  'webkitAppearance',
]);

const ALWAYS_UNCERTAIN_VAR_KEYS = new Set([
  'all',
  'display',
  'flex',
  'flexDirection',
  'flexFlow',
  'flexShrink',
  'alignItems',
  'justifyContent',
  'alignContent',
  'alignSelf',
  'position',
  'boxSizing',
  'textAlign',
  'borderStyle',
  'appearance',
  'webkitAppearance',
]);

const NON_COLOR_BG =
  /^bg-(?:clip-|origin-|repeat|no-repeat|cover|contain|auto|center|top|bottom|left|right|fixed|local|scroll|blend-)/;
const NON_COLOR_BORDER = /^border-(?:solid|dashed|dotted|double|hidden|collapse|separate|spacing(?:-|$))/;
const TEXT_SIZE_TOKEN = /^text-(?:xs|sm|base|lg|xl|[2-9]xl|\[(?:length:|[\d.]+(?:px|rem|em|%|vw|vh)|var\())/;
const FONT_WEIGHT_TOKEN = /^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[\d+\])/;
const TEXT_ALIGN_TOKEN = /^text-(?:left|center|right|justify|start|end)$/;
const DISPLAY_TOKENS = new Map<string, string>([
  ['block', 'block'],
  ['inline-block', 'inline-block'],
  ['inline', 'inline'],
  ['grid', 'grid'],
  ['inline-grid', 'inline-grid'],
  ['hidden', 'none'],
  ['contents', 'contents'],
  ['table', 'table'],
  ['flow-root', 'flow-root'],
]);
const COMMON_TAILWIND =
  /^(?:gap-|h-|max-w-|max-h-|overflow-|truncate|whitespace-|select-|transition|outline-|shadow|opacity-|z-|inset-|top-|bottom-|left-|right-|col-span-|grid-cols-|leading-|tracking-|cursor-|pointer-events-|text-|font-|space-|divide-|ring|aspect-|object-|grow|basis-|order-|flex-wrap|flex-nowrap|flex-wrap-reverse|relative|static|fixed|absolute|sticky)/;
const RESPONSIVE_VARIANTS = new Set(['sm', 'md', 'lg', 'xl', '2xl']);
const SAFE_STATE_VARIANTS = new Set([
  'hover',
  'focus',
  'focus-visible',
  'focus-within',
  'active',
  'disabled',
  'dark',
  'checked',
  'open',
  'placeholder',
  'first',
  'last',
]);
const SKIPPED_ATRULES = new Set(['keyframes', '-webkit-keyframes', 'font-face', 'property', 'theme']);

const TOKEN_RULES: readonly [RegExp, string[]][] = [
  [/^flex-(?:1|auto|initial|none|\[.+\])$/, ['flex']],
  [/^(?:flex-)?shrink(?:-\d+|-0|-\[.+\])?$/, ['flexShrink']],
  [/^justify-(?:start|end|center|between|around|evenly|stretch|normal)$/, ['justifyContent']],
  [/^content-(?:normal|center|start|end|between|around|evenly|baseline|stretch)$/, ['alignContent']],
  [/^self-(?:auto|start|end|center|stretch|baseline)$/, ['alignSelf']],
  [/^place-items-/, ['alignItems']],
  [/^place-content-/, ['alignContent', 'justifyContent']],
  [/^place-self-/, ['alignSelf']],
  [/^(?:w|size)-/, ['width']],
  [/^min-w-/, ['minWidth']],
  [/^min-h-/, ['minHeight']],
  [/^(?:static|fixed|absolute|relative|sticky)$/, ['position']],
  [TEXT_ALIGN_TOKEN, ['textAlign']],
  [TEXT_SIZE_TOKEN, ['fontSize']],
  [FONT_WEIGHT_TOKEN, ['fontWeight']],
  [/^p-/, ['padding']],
  [/^px-/, ['paddingHorizontal']],
  [/^py-/, ['paddingVertical']],
  [/^pt-/, ['paddingTop']],
  [/^pb-/, ['paddingBottom']],
  [/^p[ls]-/, ['paddingLeft']],
  [/^p[re]-/, ['paddingRight']],
  [/^-?m-/, ['margin']],
  [/^-?mx-/, ['marginHorizontal']],
  [/^-?my-/, ['marginVertical']],
  [/^-?mt-/, ['marginTop']],
  [/^-?mb-/, ['marginBottom']],
  [/^-?m[ls]-/, ['marginLeft']],
  [/^-?m[re]-/, ['marginRight']],
  [/^border-none$/, ['borderWidth', 'borderColor', 'borderStyle']],
  [/^border-(?:solid|dashed|dotted|double|hidden)$/, ['borderStyle']],
  [/^(?:border|border-(?:0|2|4|8|\[(?:\d|length:)|[xytrblse](?:-|$)))/, ['borderWidth']],
  [/^rounded(?:-|$)/, ['borderRadius']],
  [/^box-(?:border|content)$/, ['boxSizing']],
];

export function camelCaseProperty(property: string): string {
  const trimmed = property.trim();
  return trimmed.includes('-')
    ? trimmed.toLowerCase().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    : trimmed;
}

function isZeroValue(value: string | undefined): boolean {
  return !!value && /^(?:0(?:px|rem|em|%)?(?:\s+0(?:px|rem|em|%)?)*|0\s+solid(?:\s+.*)?|none)$/i.test(value.trim());
}

function mergeSimpleDeclarations(
  rules: SimpleCssRule[],
  type: SimpleCssRule['selectorType'],
  value: string,
): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (rule.selectorType === type && rule.value === value) {
      for (const [k, v] of rule.declarations) merged.set(k, v);
    }
  }
  return merged;
}

function isPseudoElement(node: any): boolean {
  return (
    node.type === 'pseudo' &&
    (node.value.startsWith('::') ||
      [':before', ':after', ':first-line', ':first-letter'].includes(node.value.toLowerCase()))
  );
}

function analyzeSelector(selectorNode: any): {
  skipPseudoElement: boolean;
  simple?: { selectorType: SimpleCssRule['selectorType']; value: string };
  tags: Set<string>;
  classes: Set<string>;
  attrs: Set<string>;
  ids: Set<string>;
  universal: boolean;
} {
  const nodes: any[] = selectorNode.nodes.filter((n: any) => n.type !== 'comment');
  if (!nodes.length) {
    return {
      skipPseudoElement: true,
      tags: new Set(),
      classes: new Set(),
      attrs: new Set(),
      ids: new Set(),
      universal: false,
    };
  }
  // A selector targeting a pseudo-element (e.g. `.item::before`, `::after`) styles the pseudo-element, not the box itself.
  if (isPseudoElement(nodes[nodes.length - 1])) {
    return {
      skipPseudoElement: true,
      tags: new Set(),
      classes: new Set(),
      attrs: new Set(),
      ids: new Set(),
      universal: false,
    };
  }

  let simple: { selectorType: SimpleCssRule['selectorType']; value: string } | undefined;
  if (nodes.length === 1) {
    const only = nodes[0];
    if (only.type === 'universal') simple = { selectorType: 'universal', value: '*' };
    else if (only.type === 'tag') simple = { selectorType: 'tag', value: only.value.toLowerCase() };
    else if (only.type === 'class') simple = { selectorType: 'class', value: only.value };
  }

  // Extract the rightmost compound selector (subject) for matching complex/conditional rules.
  let lastCombinator = -1;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].type === 'combinator') lastCombinator = i;
  }
  const subjectNodes = nodes.slice(lastCombinator + 1);
  const tags = new Set<string>();
  const classes = new Set<string>();
  const attrs = new Set<string>();
  const ids = new Set<string>();
  let universal = false;

  function collectSubject(part: any) {
    if (!part) return;
    if (part.type === 'tag') tags.add(part.value.toLowerCase());
    else if (part.type === 'class') classes.add(part.value);
    else if (part.type === 'attribute') attrs.add(part.attribute.toLowerCase());
    else if (part.type === 'id') ids.add(part.value);
    else if (part.type === 'pseudo' && Array.isArray(part.nodes)) {
      if (part.value === ':not') return;
      for (const inner of part.nodes) {
        if (!inner.nodes) continue;
        let innerComb = -1;
        for (let i = 0; i < inner.nodes.length; i++) {
          if (inner.nodes[i].type === 'combinator') innerComb = i;
        }
        for (const child of inner.nodes.slice(innerComb + 1)) collectSubject(child);
      }
    }
  }
  for (const part of subjectNodes) collectSubject(part);
  if (!tags.size && !classes.size && !attrs.size && !ids.size) universal = true;

  return { skipPseudoElement: false, simple, tags, classes, attrs, ids, universal };
}

function collectAncestorConstraints(
  rule: any,
  tags: Set<string>,
  classes: Set<string>,
  attrs: Set<string>,
  ids: Set<string>,
) {
  let parent = rule.parent;
  while (parent && parent.type === 'rule') {
    try {
      selectorParser((root) => {
        root.each((sel: any) => {
          const info = analyzeSelector(sel);
          for (const t of info.tags) tags.add(t);
          for (const c of info.classes) classes.add(c);
          for (const a of info.attrs) attrs.add(a);
          for (const id of info.ids) ids.add(id);
        });
      }).processSync(parent.selector);
    } catch {
      // Unparseable parent selector keeps conservative universal match.
    }
    parent = parent.parent;
  }
}

function parseRuleSelectors(selector: string): any[] | null {
  try {
    let nodes: any[] = [];
    selectorParser((selRoot) => {
      nodes = [...selRoot.nodes];
    }).processSync(selector);
    return nodes;
  } catch {
    return null;
  }
}

export interface CssSheetInput {
  css: string;
  writable?: boolean;
}

/** Parse CSS stylesheets with PostCSS + postcss-selector-parser into simple rules and uncertain rules. */
export function parseCssContext(...sheets: (string | CssSheetInput | undefined)[]): CssContext {
  const inputs: CssSheetInput[] = sheets
    .filter((s): s is string | CssSheetInput => !!s)
    .map((s) => (typeof s === 'string' ? { css: s, writable: false } : s))
    .filter((s) => s.css.trim().length > 0);

  const empty: CssContext = {
    preflight: false,
    hasTailwind: false,
    hasAnyRules: false,
    rules: [],
    uncertainRules: [],
    knownClasses: new Set(),
    buttonChromeReset: false,
    headingReset: false,
    paragraphReset: false,
  };
  if (!inputs.length) return empty;

  const postcss = vitePostcss();
  const rules: SimpleCssRule[] = [];
  const uncertainRules: UncertainCssRule[] = [];
  const knownClasses = new Set<string>();
  let hasPreflightImport = false;
  let hasTailwind = false;
  let tailwindPrefix: string | undefined;
  let hasAnyRules = false;

  for (const { css, writable = false } of inputs) {
    let root: any;
    try {
      root = postcss.parse(css);
    } catch (err: any) {
      return { ...empty, parseError: err?.message ?? 'CSS syntax error' };
    }

    root.walkAtRules((atRule: any) => {
      const name = atRule.name.toLowerCase();
      if (name === 'import') {
        const params = atRule.params ?? '';
        if (/['"]tailwindcss(?:\/preflight(?:\.css)?)?['"]/.test(params)) {
          hasPreflightImport = true;
          hasTailwind = true;
        } else if (/['"]tailwindcss\b/.test(params)) {
          hasTailwind = true;
        }
        const prefixMatch = /\bprefix\(\s*([A-Za-z_-][\w-]*)\s*\)/.exec(params);
        if (prefixMatch) tailwindPrefix = prefixMatch[1];
      } else if (name === 'tailwind') {
        hasTailwind = true;
        if (/^\s*base\b/.test(atRule.params ?? '')) hasPreflightImport = true;
      }
    });

    root.walkRules((rule: any) => {
      let isNested = false;
      let conditionalAtRule: string | null = null;
      let skipped = false;
      let parent = rule.parent;
      while (parent && parent.type !== 'root') {
        if (parent.type === 'rule') isNested = true;
        else if (parent.type === 'atrule') {
          const atName = parent.name.toLowerCase();
          if (SKIPPED_ATRULES.has(atName)) {
            skipped = true;
            break;
          }
          if (atName !== 'layer') conditionalAtRule = '@' + atName;
        }
        parent = parent.parent;
      }
      if (skipped) return;

      const declarations = new Map<string, string>();
      const importantRelevant = new Set<string>();
      const varRelevant = new Set<string>();
      const relevantProps = new Set<string>();
      let hasApply = false;
      let hasAll = false;

      for (const child of rule.nodes ?? []) {
        if (child.type === 'atrule' && child.name.toLowerCase() === 'apply') {
          hasApply = true;
        } else if (child.type === 'decl') {
          if (child.prop.startsWith('--')) {
            if (child.prop === '--tw-border-style') hasTailwind = true;
            continue;
          }
          const key = camelCaseProperty(child.prop);
          const value = child.value.trim();
          if (!value) continue;
          declarations.set(key, value);
          if (key === 'all') hasAll = true;
          if (ALL_RELEVANT_KEYS.has(key)) {
            relevantProps.add(key);
            if (child.important) importantRelevant.add(key);
            if (/\bvar\s*\(/i.test(value)) varRelevant.add(key);
          }
        }
      }

      if (!hasApply && !declarations.size) return;
      hasAnyRules = true;

      const parsedSelectors = parseRuleSelectors(rule.selector);

      if (!parsedSelectors) {
        if (hasApply || relevantProps.size) {
          uncertainRules.push({
            tags: new Set(),
            classes: new Set(),
            attrs: new Set(),
            ids: new Set(),
            universal: true,
            props: relevantProps,
            hasApply,
            isConditional: !!conditionalAtRule,
            isSimpleMediaClass: false,
            isWritableAppearancePReset: false,
            reason: 'unparseable CSS selector "' + rule.selector + '"',
          });
        }
        return;
      }

      for (const selNode of parsedSelectors) {
        const info = analyzeSelector(selNode);
        if (info.skipPseudoElement) continue;
        if (info.simple?.selectorType === 'class') knownClasses.add(info.simple.value);
        for (const cls of info.classes) knownClasses.add(cls);

        // Allow var() on Tailwind utility classes (e.g. `.px-3`, `.text-sm`, `.border-border`) or
        // universal `*` reset `border-color: var(--border)` for non-keyword properties; report any other var().
        const isTailwindUtilityClass =
          info.simple?.selectorType === 'class' && resolveBaseTailwindToken(info.simple.value).isTailwind;
        const unsafeVarProps = [...varRelevant].filter((prop) => {
          if (ALWAYS_UNCERTAIN_VAR_KEYS.has(prop)) return true;
          if (isTailwindUtilityClass) return false;
          if (info.simple?.selectorType === 'universal' && prop === 'borderColor') return false;
          return true;
        });

        const isFullyUnderstood =
          !isNested &&
          !conditionalAtRule &&
          !hasApply &&
          !hasAll &&
          !importantRelevant.size &&
          !unsafeVarProps.length &&
          !!info.simple;

        if (isFullyUnderstood && info.simple) {
          rules.push({
            selectorType: info.simple.selectorType,
            value: info.simple.value,
            declarations,
            fromWritable: writable,
          });
          if (
            info.simple.selectorType === 'class' &&
            info.simple.value === 'flex' &&
            declarations.get('display') === 'flex'
          ) {
            hasTailwind = true;
          }
          continue;
        }

        if (!hasApply && !hasAll && !relevantProps.size) continue;

        const tags = new Set(info.tags);
        const classes = new Set(info.classes);
        const attrs = new Set(info.attrs);
        const ids = new Set(info.ids);
        let universal = info.universal;
        if (isNested && selNode.toString().includes('&')) {
          collectAncestorConstraints(rule, tags, classes, attrs, ids);
          if (tags.size || classes.size || attrs.size || ids.size) universal = false;
        }

        const reason = hasApply
          ? '@apply directive in "' + rule.selector + '"'
          : hasAll
            ? 'all shorthand declaration in "' + rule.selector + '"'
            : unsafeVarProps.length
              ? 'CSS var() in ' + unsafeVarProps[0] + ' inside "' + rule.selector + '"'
              : importantRelevant.size
                ? '!important declaration in "' + rule.selector + '"'
                : isNested
                  ? 'nested CSS rule "' + rule.selector + '"'
                  : conditionalAtRule
                    ? conditionalAtRule + ' rule "' + rule.selector + '"'
                    : 'complex CSS selector "' + selNode.toString().trim() + '"';

        const isSimpleMediaClass =
          !isNested &&
          !hasApply &&
          !importantRelevant.size &&
          conditionalAtRule === '@media' &&
          info.simple?.selectorType === 'class';

        const selText = selNode.toString().trim();
        const isWritableAppearancePReset =
          writable &&
          !isNested &&
          !conditionalAtRule &&
          !hasApply &&
          !importantRelevant.size &&
          /^\.[A-Za-z_-][\w-]*\s+p$/.test(selText) &&
          [...relevantProps].every((p) => p.startsWith('margin'));

        uncertainRules.push({
          tags,
          classes,
          attrs,
          ids,
          universal,
          props: relevantProps,
          hasApply,
          isConditional: !!conditionalAtRule,
          isSimpleMediaClass,
          mediaClassName: isSimpleMediaClass ? info.simple!.value : undefined,
          mediaDisplay: isSimpleMediaClass ? declarations.get('display') : undefined,
          isWritableAppearancePReset,
          reason,
        });
      }
    });
  }

  const universal = mergeSimpleDeclarations(rules, 'universal', '*');
  const button = new Map([...universal, ...mergeSimpleDeclarations(rules, 'tag', 'button')]);
  const paragraph = new Map([...universal, ...mergeSimpleDeclarations(rules, 'tag', 'p')]);

  const headingReset = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].every((tag) => {
    const decls = new Map([...universal, ...mergeSimpleDeclarations(rules, 'tag', tag)]);
    const fontReset =
      decls.get('font') === 'inherit' || (decls.get('fontSize') === 'inherit' && decls.get('fontWeight') === 'inherit');
    const marginReset =
      isZeroValue(decls.get('margin')) ||
      (isZeroValue(decls.get('marginTop')) && isZeroValue(decls.get('marginBottom')));
    return fontReset && marginReset;
  });

  const paragraphReset =
    isZeroValue(paragraph.get('margin')) ||
    (isZeroValue(paragraph.get('marginTop')) && isZeroValue(paragraph.get('marginBottom')));

  const buttonAppearanceReset = button.get('appearance') === 'none' || button.get('webkitAppearance') === 'none';
  const buttonBgReset = button.get('backgroundColor') === 'transparent' || button.get('background') === 'transparent';
  const buttonBorderReset = isZeroValue(button.get('border')) || isZeroValue(button.get('borderWidth'));
  const buttonPadReset = isZeroValue(button.get('padding'));
  const buttonChromeReset =
    (buttonAppearanceReset && (buttonBgReset || buttonBorderReset || buttonPadReset)) ||
    (buttonBgReset && buttonBorderReset && buttonPadReset);

  const universalBoxReset =
    universal.get('boxSizing') === 'border-box' &&
    isZeroValue(universal.get('margin')) &&
    isZeroValue(universal.get('padding')) &&
    (isZeroValue(universal.get('border')) || isZeroValue(universal.get('borderWidth')));

  const preflight = hasPreflightImport || (universalBoxReset && headingReset && buttonChromeReset);

  return {
    preflight,
    hasTailwind: preflight || hasTailwind,
    tailwindPrefix,
    hasAnyRules,
    rules,
    uncertainRules,
    knownClasses,
    buttonChromeReset,
    headingReset,
    paragraphReset,
  };
}

function splitVariants(token: string): { variants: string[]; base: string } {
  const variants: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === ':' && depth === 0) {
      variants.push(token.slice(start, i));
      start = i + 1;
    }
  }
  return { variants, base: token.slice(start) };
}

function resolveBaseTailwindToken(base: string): TailwindTokenEffect {
  if (/^\[.*:.*\]$/.test(base)) {
    return {
      authored: [],
      isTailwind: true,
      uncertainReason:
        'has arbitrary CSS property class "' + base + '" whose layout defaults cannot be determined statically',
    };
  }
  const flex = flexUtility(base);
  if (flex) {
    return {
      display: flex.display,
      authored: flex.flexDirection ? ['flexDirection'] : [],
      isTailwind: true,
    };
  }
  if (DISPLAY_TOKENS.has(base)) {
    return { display: DISPLAY_TOKENS.get(base), authored: [], isTailwind: true };
  }
  if (/^items-(start|end|center|baseline|stretch)$/.test(base)) {
    return { authored: ['alignItems'], alignItems: base.slice(6), isTailwind: true };
  }
  for (const [pattern, authored] of TOKEN_RULES) {
    if (pattern.test(base)) return { authored, isTailwind: true };
  }
  if (base.startsWith('border-') && !NON_COLOR_BORDER.test(base)) {
    return { authored: ['borderColor'], isTailwind: true };
  }
  if (base.startsWith('bg-') && !NON_COLOR_BG.test(base)) {
    return { authored: ['backgroundColor'], isTailwind: true };
  }
  if (COMMON_TAILWIND.test(base)) {
    return { authored: [], isTailwind: true };
  }
  return { authored: [], isTailwind: false };
}

/** Resolve one Tailwind utility token strictly: reject arbitrary/prefixed/unknown/conditional-flex tokens. */
export function resolveTailwindToken(raw: string, tailwindPrefix?: string): TailwindTokenEffect {
  const token = raw.replace(/!$/, '');
  if (!token) return { authored: [], isTailwind: false };

  const { variants, base } = splitVariants(token);
  if (!variants.length) return resolveBaseTailwindToken(base);

  if (tailwindPrefix && variants[0] === tailwindPrefix) {
    return {
      authored: [],
      isTailwind: true,
      uncertainReason:
        'has prefixed Tailwind class "' + raw + '" whose layout defaults cannot be determined statically',
    };
  }

  const baseEff = resolveBaseTailwindToken(base);
  if (baseEff.uncertainReason) {
    return {
      ...baseEff,
      uncertainReason: 'has class "' + raw + '" whose layout defaults cannot be determined statically',
    };
  }

  const isResponsiveOnly = variants.every((v) => RESPONSIVE_VARIANTS.has(v));
  const isSafeState = variants.every((v) => RESPONSIVE_VARIANTS.has(v) || SAFE_STATE_VARIANTS.has(v));

  // Any variant setting `inline-flex` or non-responsive `flex` (e.g. `group-hover:flex`, `tw:flex`) is uncertain.
  if (baseEff.display === 'inline-flex') {
    return {
      authored: [],
      isTailwind: true,
      uncertainReason: 'has conditional inline-flex class "' + raw + '" whose defaults cannot be determined statically',
    };
  }
  if (baseEff.display === 'flex') {
    if (isResponsiveOnly) {
      return { responsiveFlexVariant: 'flex', authored: [], isTailwind: true };
    }
    return {
      authored: [],
      isTailwind: true,
      uncertainReason: 'has conditional flex class "' + raw + '" whose defaults cannot be determined statically',
    };
  }
  if (baseEff.authored.includes('flexDirection')) {
    if (isResponsiveOnly) {
      return { responsiveFlexVariant: 'direction', authored: [], isTailwind: true };
    }
    return {
      authored: [],
      isTailwind: true,
      uncertainReason:
        'has conditional flex-direction class "' + raw + '" whose defaults cannot be determined statically',
    };
  }

  // Known non-flex utility under a standard responsive/state variant (e.g. `hover:text-foreground`, `sm:max-w-3xl`, `lg:hidden`).
  if (baseEff.isTailwind && isSafeState) {
    return { authored: [], isTailwind: true };
  }

  return {
    authored: [],
    isTailwind: true,
    uncertainReason: 'has variant class "' + raw + '" whose layout defaults cannot be determined statically',
  };
}
