import { flexUtility } from './migrate-defaults.ts';

export interface CssRuleInfo {
  selectors: string[];
  declarations: Map<string, string>;
}

export interface CssContext {
  preflight: boolean;
  hasTailwind: boolean;
  rules: CssRuleInfo[];
  uncertainFlexClasses: Set<string>;
  buttonChromeReset: boolean;
  headingReset: boolean;
  paragraphReset: boolean;
}

export interface TailwindTokenEffect {
  display?: string;
  responsiveDisplay?: string;
  authored: string[];
  alignItems?: string;
  isTailwind: boolean;
}

const PREFLIGHT_IMPORT = /@import\s+(?:url\(\s*)?['"]tailwindcss(?:\/preflight(?:\.css)?)?['"]|@tailwind\s+base\b/;
const TAILWIND_MARKER =
  /@import\s+(?:url\(\s*)?['"]tailwindcss\b|@tailwind\b|--tw-border-style\s*:|\.flex\s*\{\s*display\s*:\s*flex\b/;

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
  /^(?:gap-|h-|max-w-|max-h-|overflow-|truncate|whitespace-|select-|transition|outline-|shadow|opacity-|z-|inset-|top-|bottom-|left-|right-|col-span-|grid-cols-|leading-|tracking-|cursor-|pointer-events-|text-|font-|space-|divide-|ring|aspect-|object-|grow|basis-|order-)/;
const RESPONSIVE_PREFIX = /^(?:sm|md|lg|xl|2xl):/;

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
  [/^border-none$/, ['borderWidth', 'borderColor']],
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

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === separator && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function parseDeclarations(block: string): Map<string, string> {
  const decls = new Map<string, string>();
  for (const raw of splitTopLevel(block, ';')) {
    const colon = raw.indexOf(':');
    if (colon === -1) continue;
    const key = raw.slice(0, colon).trim();
    if (!key || key.startsWith('--')) continue;
    const value = raw
      .slice(colon + 1)
      .replace(/!important\s*$/i, '')
      .trim();
    if (value) decls.set(camelCaseProperty(key), value);
  }
  return decls;
}

function extractCssRules(css: string, rules: CssRuleInfo[]) {
  let i = 0;
  const len = css.length;
  while (i < len) {
    while (i < len && /\s/.test(css[i])) i++;
    if (i >= len) break;
    const start = i;
    let quote = '';
    while (i < len) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '{' || ch === ';') break;
      i++;
    }
    if (i >= len) break;
    const header = css.slice(start, i).trim();
    if (css[i] === ';') {
      i++;
      continue;
    }
    const bodyStart = i + 1;
    let depth = 1;
    i++;
    quote = '';
    while (i < len && depth > 0) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      i++;
    }
    const body = css.slice(bodyStart, i - 1);
    if (header.startsWith('@')) {
      if (/^@layer\b/i.test(header)) extractCssRules(body, rules);
      continue;
    }
    if (!header) continue;
    const selectors = splitTopLevel(header, ',')
      .map((s) => s.trim())
      .filter(Boolean);
    const declarations = parseDeclarations(body);
    if (selectors.length && declarations.size) rules.push({ selectors, declarations });
  }
}

function isZeroValue(value: string | undefined): boolean {
  return !!value && /^(?:0(?:px|rem|em|%)?(?:\s+0(?:px|rem|em|%)?)*|0\s+solid(?:\s+.*)?|none)$/i.test(value.trim());
}

function mergeMatchingDeclarations(rules: CssRuleInfo[], matcher: (selector: string) => boolean): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (rule.selectors.some(matcher)) {
      for (const [k, v] of rule.declarations) merged.set(k, v);
    }
  }
  return merged;
}

/** Parse CSS stylesheets into reset flags, unconditional rules, and contextual flex classes. */
export function parseCssContext(...sheets: (string | undefined)[]): CssContext {
  const combined = sheets.filter(Boolean).join('\n');
  if (!combined.trim()) {
    return {
      preflight: false,
      hasTailwind: false,
      rules: [],
      uncertainFlexClasses: new Set(),
      buttonChromeReset: false,
      headingReset: false,
      paragraphReset: false,
    };
  }
  const stripped = combined.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rules: CssRuleInfo[] = [];
  extractCssRules(stripped, rules);

  const universal = mergeMatchingDeclarations(rules, (s) => s === '*');
  const button = new Map([...universal, ...mergeMatchingDeclarations(rules, (s) => s === 'button')]);
  const paragraph = new Map([...universal, ...mergeMatchingDeclarations(rules, (s) => s === 'p')]);

  const headingReset = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].every((tag) => {
    const decls = new Map([...universal, ...mergeMatchingDeclarations(rules, (s) => s === tag)]);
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

  const preflight = PREFLIGHT_IMPORT.test(stripped) || (universalBoxReset && headingReset && buttonChromeReset);
  const hasTailwind = preflight || TAILWIND_MARKER.test(stripped);

  const directClasses = new Set<string>();
  const contextualFlex = new Set<string>();
  for (const rule of rules) {
    const display = rule.declarations.get('display');
    for (const sel of rule.selectors) {
      if (/^\.[A-Za-z_-][\w-]*$/.test(sel)) {
        if (display) directClasses.add(sel.slice(1));
      } else if (display === 'flex' || display === 'inline-flex') {
        const tail = sel.match(/\.([A-Za-z_-][\w-]*)$/)?.[1];
        if (tail && !sel.includes(':')) contextualFlex.add(tail);
      }
    }
  }
  const uncertainFlexClasses = new Set([...contextualFlex].filter((cls) => !directClasses.has(cls)));

  return {
    preflight,
    hasTailwind,
    rules,
    uncertainFlexClasses,
    buttonChromeReset,
    headingReset,
    paragraphReset,
  };
}

/** Resolve one Tailwind utility token into display/authored CSS properties. */
export function resolveTailwindToken(raw: string): TailwindTokenEffect {
  const token = raw.replace(/!$/, '');
  if (!token) return { authored: [], isTailwind: false };

  if (token.includes(':')) {
    if (RESPONSIVE_PREFIX.test(token)) {
      const suffix = token.replace(RESPONSIVE_PREFIX, '');
      if (!suffix.includes(':')) {
        const flex = flexUtility(suffix);
        if (flex?.display) return { responsiveDisplay: flex.display, authored: [], isTailwind: true };
      }
    }
    return { authored: [], isTailwind: true };
  }

  const flex = flexUtility(token);
  if (flex) {
    return {
      display: flex.display,
      authored: flex.flexDirection ? ['flexDirection'] : [],
      isTailwind: true,
    };
  }

  if (DISPLAY_TOKENS.has(token)) {
    return { display: DISPLAY_TOKENS.get(token), authored: [], isTailwind: true };
  }

  if (/^items-(start|end|center|baseline|stretch)$/.test(token)) {
    return { authored: ['alignItems'], alignItems: token.slice(6), isTailwind: true };
  }

  for (const [pattern, authored] of TOKEN_RULES) {
    if (pattern.test(token)) return { authored, isTailwind: true };
  }

  if (token.startsWith('border-') && !NON_COLOR_BORDER.test(token)) {
    return { authored: ['borderColor'], isTailwind: true };
  }
  if (token.startsWith('bg-') && !NON_COLOR_BG.test(token)) {
    return { authored: ['backgroundColor'], isTailwind: true };
  }
  if (COMMON_TAILWIND.test(token)) {
    return { authored: [], isTailwind: true };
  }

  return { authored: [], isTailwind: false };
}
