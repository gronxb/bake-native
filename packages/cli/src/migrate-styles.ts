import {
  ALL_RELEVANT_KEYS,
  type CssContext,
  type CssSheetInput,
  type UncertainCssRule,
  camelCaseProperty,
  parseCssContext,
  resolveTailwindToken,
} from './migrate-css-context.ts';
import {
  type Declarations,
  type MigrationContext,
  type Primitive,
  flexUtility,
  migrationDefaults,
  migrationSources,
} from './migrate-defaults.ts';

export { parseCssContext, resolveTailwindToken, type CssContext, type CssSheetInput };
export type ParentLayout = 'unknown' | 'already-flex' | 'stretch-column' | 'nonstretch-column' | 'inline-block-flow';
export type Edit = { start: number; end: number; text: string };

export interface ClassLiteralSpan {
  start: number;
  end: number;
  value: string;
}

interface StaticBranch {
  tokens: string[];
  literal: ClassLiteralSpan | null;
}

export interface ResolvedBranch {
  literal: ClassLiteralSpan | null;
  tokens: string[];
  defaults: Declarations;
  display?: string;
}

export type ElementStyleAnalysis =
  | { uncertain: true; reason: string; childLayout: ParentLayout }
  | {
      uncertain: false;
      display?: string;
      usesTailwind: boolean;
      styleObject: any | null;
      branches: ResolvedBranch[];
      uniformDefaults: Declarations | null;
      childLayout: ParentLayout;
    };

const TAILWIND_DEFAULTS = new Map<string, string>([
  ['flexDirection:row', 'flex-row'],
  ['alignSelf:flex-start', 'self-start'],
  ['width:fit-content', 'w-fit'],
  ['alignItems:center', 'items-center'],
  ['justifyContent:center', 'justify-center'],
  ['textAlign:center', 'text-center'],
  ['fontWeight:bold', 'font-bold'],
  ['borderStyle:solid', 'border-solid'],
  ['boxSizing:content-box', 'box-content'],
  ['flexShrink:0', 'shrink-0'],
  ['minWidth:0', 'min-w-0'],
  ['minHeight:0', 'min-h-0'],
  ['position:relative', 'relative'],
  ['alignContent:flex-start', 'content-start'],
]);

const BLOCK_FLEX_RELEVANT_KEYS = new Set(['all', 'display', 'flexDirection', 'flexFlow']);
const INLINE_FLEX_RELEVANT_KEYS = new Set(['all', 'display', 'flexDirection', 'flexFlow', 'width', 'alignSelf']);
const RN_VIEW_RELEVANT_KEYS = new Set([
  'all',
  'display',
  'flex',
  'flexShrink',
  'minWidth',
  'minHeight',
  'position',
  'alignContent',
]);
const INPUT_RELEVANT_KEYS = new Set(['all', 'display', 'boxSizing']);

const HEADING_RELEVANT_KEYS = new Set([
  'all',
  'display',
  'flexDirection',
  'flexFlow',
  'font',
  'fontSize',
  'fontWeight',
  'margin',
  'marginVertical',
  'marginBlock',
  'marginTop',
  'marginBottom',
]);

const PARAGRAPH_RELEVANT_KEYS = new Set([
  'all',
  'display',
  'flexDirection',
  'flexFlow',
  'font',
  'fontSize',
  'margin',
  'marginVertical',
  'marginBlock',
  'marginTop',
  'marginBottom',
]);

function relevantKeysFor(sourceKey: string, isInlineFlex = false): Set<string> {
  if (sourceKey === 'button') return ALL_RELEVANT_KEYS;
  if (sourceKey === 'react-native:View') return RN_VIEW_RELEVANT_KEYS;
  if (sourceKey === 'input' || sourceKey === 'textarea') return INPUT_RELEVANT_KEYS;
  if (/^h[1-6]$/.test(sourceKey)) return HEADING_RELEVANT_KEYS;
  if (sourceKey === 'p') return PARAGRAPH_RELEVANT_KEYS;
  return isInlineFlex ? INLINE_FLEX_RELEVANT_KEYS : BLOCK_FLEX_RELEVANT_KEYS;
}

function splitTokens(text: string): string[] {
  return text.trim() ? text.trim().split(/\s+/) : [];
}

function extractClassExprBranches(expr: any): StaticBranch[] | null {
  if (!expr) return null;
  if (expr.type === 'Literal') {
    if (expr.value === null || expr.value === false || expr.value === '') return [{ tokens: [], literal: null }];
    if (typeof expr.value === 'string') {
      return [{ tokens: splitTokens(expr.value), literal: { start: expr.start, end: expr.end, value: expr.value } }];
    }
    return null;
  }
  if (expr.type === 'Identifier' && expr.name === 'undefined') return [{ tokens: [], literal: null }];
  if (expr.type === 'TemplateLiteral' && expr.expressions.length === 0) {
    const raw = expr.quasis[0]?.value?.cooked ?? '';
    return [{ tokens: splitTokens(raw), literal: { start: expr.start, end: expr.end, value: raw } }];
  }
  if (expr.type === 'ConditionalExpression') {
    const left = extractClassExprBranches(expr.consequent);
    const right = extractClassExprBranches(expr.alternate);
    return left && right ? [...left, ...right] : null;
  }
  return null;
}

function extractStaticClassBranches(attr: any): StaticBranch[] | null {
  if (!attr?.value) return [{ tokens: [], literal: null }];
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return [
      {
        tokens: splitTokens(attr.value.value),
        literal: { start: attr.value.start, end: attr.value.end, value: attr.value.value },
      },
    ];
  }
  return attr.value.type === 'JSXExpressionContainer' ? extractClassExprBranches(attr.value.expression) : null;
}

function staticPrimitive(node: any): string | number | null | undefined {
  if (!node) return undefined;
  if (node.type === 'Literal') {
    if (typeof node.value === 'string' || typeof node.value === 'number') return node.value;
    if (node.value === null) return null;
  }
  if (node.type === 'Identifier' && node.name === 'undefined') return null;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value?.cooked ?? '';
  if (
    node.type === 'UnaryExpression' &&
    (node.operator === '-' || node.operator === '+') &&
    node.argument?.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    return node.operator === '-' ? -node.argument.value : node.argument.value;
  }
  return undefined;
}

interface ParsedInlineStyle {
  uncertain?: string;
  authored: Set<string>;
  display?: string;
  alignItems?: string;
  styleObject: any | null;
}

function parseInlineStyle(attr: any): ParsedInlineStyle {
  const authored = new Set<string>();
  if (!attr) return { authored, styleObject: null };
  if (attr.value?.type !== 'JSXExpressionContainer') {
    return {
      uncertain: 'has a non-object style attribute whose defaults cannot be determined statically',
      authored,
      styleObject: null,
    };
  }
  const expr = attr.value.expression;
  if ((expr.type === 'Literal' && expr.value === null) || (expr.type === 'Identifier' && expr.name === 'undefined')) {
    return { authored, styleObject: null };
  }
  if (expr.type !== 'ObjectExpression') {
    return {
      uncertain: 'has a dynamic style expression whose defaults cannot be determined statically',
      authored,
      styleObject: null,
    };
  }
  let display: string | undefined;
  let alignItems: string | undefined;
  for (const prop of expr.properties) {
    if (prop.type === 'SpreadElement') {
      return {
        uncertain: 'has a style spread whose defaults cannot be determined statically',
        authored,
        styleObject: null,
      };
    }
    if (prop.computed) {
      return {
        uncertain: 'has a computed style property whose defaults cannot be determined statically',
        authored,
        styleObject: null,
      };
    }
    const rawKey = prop.key?.name ?? prop.key?.value;
    if (typeof rawKey !== 'string') {
      return {
        uncertain: 'has an unreadable style key whose defaults cannot be determined statically',
        authored,
        styleObject: null,
      };
    }
    const key = camelCaseProperty(rawKey);
    if (key === 'all') {
      return {
        uncertain: 'has an inline all shorthand whose defaults cannot be determined statically',
        authored,
        styleObject: null,
      };
    }
    const value = staticPrimitive(prop.value);
    if (value === null) continue;
    if (value === undefined) {
      if (ALL_RELEVANT_KEYS.has(key)) {
        return {
          uncertain: 'has a dynamic ' + rawKey + ' style whose defaults cannot be determined statically',
          authored,
          styleObject: null,
        };
      }
      continue;
    }
    if (ALL_RELEVANT_KEYS.has(key) && typeof value === 'string' && /\bvar\s*\(/i.test(value)) {
      return {
        uncertain: 'has CSS var() in inline ' + rawKey + ' style whose defaults cannot be determined statically',
        authored,
        styleObject: null,
      };
    }
    authored.add(key);
    if (key === 'display') display = String(value);
    if (key === 'alignItems') alignItems = String(value);
  }
  return { authored, display, alignItems, styleObject: expr };
}

function sameDeclarations(a: Declarations, b: Declarations): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function childLayoutOf(
  target: Primitive,
  display: string | undefined,
  hasResponsiveFlex: boolean,
  flexDirection: string | undefined,
  alignItems: string | undefined,
): ParentLayout {
  if (
    display === 'flex' ||
    display === 'inline-flex' ||
    display === 'grid' ||
    display === 'inline-grid' ||
    hasResponsiveFlex
  ) {
    return 'already-flex';
  }
  if (target === 'view' || target === 'pressable' || target === 'scroll-view') {
    const dir = flexDirection ?? 'column';
    if (dir === 'row' || dir === 'row-reverse') return 'already-flex';
    return alignItems && alignItems !== 'stretch' && alignItems !== 'normal' ? 'nonstretch-column' : 'stretch-column';
  }
  return 'unknown';
}

function ruleMatchesElement(
  rule: UncertainCssRule,
  tagName: string,
  tokens: Set<string>,
  attrNames: Set<string>,
  idValue: string | null,
  relevant: Set<string>,
  hasUnconditionalFlexDir: boolean,
  needsFlexDirDefault: boolean,
): boolean {
  if (rule.isWritableAppearancePReset) return false;
  if (!rule.hasApply && ![...rule.props].some((p) => relevant.has(p))) return false;

  // Match selector subject against element tag, classes, attributes, and id.
  let selectorMatches = rule.universal;
  if (!selectorMatches) {
    const classOk = rule.classes.size === 0 || [...rule.classes].some((c) => tokens.has(c));
    const idOk = rule.ids.size === 0 || (idValue !== null && (idValue === '*dynamic*' || rule.ids.has(idValue)));
    const attrOk = rule.attrs.size === 0 || [...rule.attrs].some((a) => attrNames.has(a));
    const tagOk = rule.tags.size === 0 || (tagName !== '' && rule.tags.has(tagName));
    selectorMatches = classOk && idOk && attrOk && tagOk;
  }
  if (!selectorMatches) return false;

  // Responsive Tailwind classes like `.lg:flex`, `.lg:flex-row`, or `.lg:hidden` are safe ONLY when:
  // - display is `none` (hidden), OR
  // - the element already sets an unconditional flex direction (e.g. `flex-col`) and we emit no direction default.
  if (rule.isSimpleMediaClass && rule.mediaClassName && tokens.has(rule.mediaClassName)) {
    const props = [...rule.props];
    if (props.length === 1 && props[0] === 'display' && rule.mediaDisplay === 'none') {
      return false;
    }
    if (
      hasUnconditionalFlexDir &&
      !needsFlexDirDefault &&
      rule.mediaDisplay !== 'inline-flex' &&
      props.every((p) => p === 'display' || p === 'flexDirection')
    ) {
      return false;
    }
  }
  return true;
}

export function parentLayoutForPrimitive(_node: any, tag: string, _css: CssContext): ParentLayout {
  return ['view', 'View', 'pressable', 'Pressable', 'scroll-view', 'ScrollView'].includes(tag)
    ? 'already-flex'
    : 'unknown';
}

export function analyzeElementStyles(
  node: any,
  sourceKey: string,
  target: Primitive,
  css: CssContext,
  parentLayout: ParentLayout,
  inputType?: string,
  extraReset = false,
): ElementStyleAnalysis {
  if (!Object.hasOwn(migrationSources, sourceKey)) {
    return {
      uncertain: false,
      usesTailwind: css.hasTailwind,
      styleObject: null,
      branches: [{ literal: null, tokens: [], defaults: {} }],
      uniformDefaults: {},
      childLayout: 'unknown',
    };
  }
  if (css.parseError) {
    return {
      uncertain: true,
      reason: 'cannot determine layout defaults because CSS failed to parse: ' + css.parseError,
      childLayout: 'unknown',
    };
  }

  const attrs = new Map<string, any>();
  const attrNames = new Set<string>();
  let idValue: string | null = null;
  for (const attr of node.openingElement.attributes) {
    if (!attr.name) continue;
    const rawName = attr.name.name;
    attrs.set(rawName, attr);
    attrNames.add(rawName.toLowerCase());
    if (rawName === 'className') attrNames.add('class');
    if (rawName === 'id') {
      const v = staticPrimitive(attr.value?.expression ?? attr.value);
      idValue = typeof v === 'string' ? v : '*dynamic*';
    }
  }

  const classBranches = extractStaticClassBranches(attrs.get('class') ?? attrs.get('className'));
  if (!classBranches) {
    return {
      uncertain: true,
      reason: 'has a dynamic class expression whose defaults cannot be determined statically',
      childLayout: 'unknown',
    };
  }
  const inline = parseInlineStyle(attrs.get('style'));
  if (inline.uncertain) return { uncertain: true, reason: inline.uncertain, childLayout: 'unknown' };

  const tagName = sourceKey.startsWith('react-native:') ? '' : sourceKey;
  const resolvedBranches: ResolvedBranch[] = [];
  let usesTailwind = css.hasTailwind;
  let firstDisplay: string | undefined;
  let firstChildLayout: ParentLayout = 'unknown';

  for (const branch of classBranches) {
    const authored = new Set<string>();
    const tokenSet = new Set(branch.tokens);
    const responsiveVariants: ('flex' | 'direction')[] = [];
    let display: string | undefined;
    let flexDirection: string | undefined;
    let alignItems: string | undefined;
    let readOnlyClassSetsRelevant = false;

    if (tagName) {
      for (const rule of css.rules) {
        if (rule.selectorType !== 'universal' && !(rule.selectorType === 'tag' && rule.value === tagName)) continue;
        for (const [k, v] of rule.declarations) {
          authored.add(k);
          if (k === 'display') display = v;
          if (k === 'flexDirection') flexDirection = v;
          if (k === 'alignItems') alignItems = v;
        }
      }
    }

    for (const token of branch.tokens) {
      const eff = resolveTailwindToken(token, css.tailwindPrefix);
      if (eff.uncertainReason) {
        return { uncertain: true, reason: eff.uncertainReason, childLayout: 'unknown' };
      }
      if (css.hasTailwind && !eff.isTailwind && !css.knownClasses.has(token)) {
        return {
          uncertain: true,
          reason: 'has unknown class "' + token + '" whose layout defaults cannot be determined statically',
          childLayout: 'unknown',
        };
      }
      if (eff.isTailwind) usesTailwind = true;
      if (eff.display) display = eff.display;
      if (eff.responsiveFlexVariant) responsiveVariants.push(eff.responsiveFlexVariant);
      if (eff.alignItems) alignItems = eff.alignItems;
      for (const k of eff.authored) authored.add(k);
      const flex = flexUtility(token);
      if (flex?.flexDirection) flexDirection = flex.flexDirection;
    }

    for (const rule of css.rules) {
      if (rule.selectorType !== 'class' || !tokenSet.has(rule.value)) continue;
      for (const [k, v] of rule.declarations) {
        authored.add(k);
        if (k === 'display') display = v;
        if (k === 'flexDirection') flexDirection = v;
        if (k === 'alignItems') alignItems = v;
        if (!rule.fromWritable && ALL_RELEVANT_KEYS.has(k)) readOnlyClassSetsRelevant = true;
      }
    }

    for (const k of inline.authored) authored.add(k);
    if (inline.display) display = inline.display;
    if (inline.alignItems) alignItems = inline.alignItems;

    const relevant = relevantKeysFor(sourceKey, display === 'inline-flex');

    const hasUnconditionalFlexDir = authored.has('flexDirection') || authored.has('flexFlow');
    if (responsiveVariants.length && !hasUnconditionalFlexDir) {
      return {
        uncertain: true,
        reason: 'has a responsive flex class without an unconditional flex direction',
        childLayout: 'unknown',
      };
    }

    if (sourceKey === 'button' && (!display || display === 'inline-block') && parentLayout === 'inline-block-flow') {
      return {
        uncertain: true,
        reason: 'sits beside inline siblings in a block container; wrap siblings in a flex-row View before converting',
        childLayout: 'unknown',
      };
    }

    const tagPreflight =
      css.preflight ||
      extraReset ||
      (sourceKey === 'button' && css.buttonChromeReset) ||
      (/^h[1-6]$/.test(sourceKey) && css.headingReset) ||
      (sourceKey === 'p' && css.paragraphReset);
    const losesInlineSizing: MigrationContext['losesInlineSizing'] =
      parentLayout === 'stretch-column' ? 'stretch-column' : parentLayout === 'unknown' ? 'normal-flow' : undefined;

    const defaults = migrationDefaults(sourceKey, {
      preflight: tagPreflight,
      display,
      inputType,
      losesInlineSizing,
      authored,
      target,
    });

    // Fail-closed: report if ANY conditional, nested, complex, !important, or @apply rule could affect this element.
    for (const uRule of css.uncertainRules) {
      if (
        ruleMatchesElement(
          uRule,
          tagName,
          tokenSet,
          attrNames,
          idValue,
          relevant,
          hasUnconditionalFlexDir,
          defaults.flexDirection !== undefined,
        )
      ) {
        return {
          uncertain: true,
          reason: 'matches ' + uRule.reason + ' whose defaults cannot be determined statically',
          childLayout: 'unknown',
        };
      }
    }

    // Never emit an inline style that would beat an existing read-only CSS class rule.
    if (readOnlyClassSetsRelevant && Object.keys(defaults).length > 0) {
      const canEmitAllViaTailwind =
        usesTailwind &&
        branch.literal !== null &&
        Object.entries(defaults).every(([k, v]) => TAILWIND_DEFAULTS.has(k + ':' + v));
      if (!canEmitAllViaTailwind) {
        return {
          uncertain: true,
          reason: 'uses a read-only CSS class whose missing defaults cannot be added without inline style overrides',
          childLayout: 'unknown',
        };
      }
    }

    resolvedBranches.push({ literal: branch.literal, tokens: branch.tokens, defaults, display });
    if (resolvedBranches.length === 1) {
      firstDisplay = display;
      firstChildLayout = childLayoutOf(
        target,
        display,
        responsiveVariants.includes('flex'),
        flexDirection ?? (typeof defaults.flexDirection === 'string' ? defaults.flexDirection : undefined),
        alignItems,
      );
    }
  }

  const firstDefaults = resolvedBranches[0].defaults;
  const allSame = resolvedBranches.every((b) => sameDeclarations(b.defaults, firstDefaults));
  if (!allSame) {
    const canPatchPerBranch =
      usesTailwind &&
      resolvedBranches.every(
        (b) => b.literal !== null && Object.entries(b.defaults).every(([k, v]) => TAILWIND_DEFAULTS.has(k + ':' + v)),
      );
    if (!canPatchPerBranch) {
      return {
        uncertain: true,
        reason: 'has conditional classes with differing layout defaults',
        childLayout: firstChildLayout,
      };
    }
  }

  return {
    uncertain: false,
    display: firstDisplay,
    usesTailwind,
    styleObject: inline.styleObject,
    branches: resolvedBranches,
    uniformDefaults: allSame ? firstDefaults : null,
    childLayout: firstChildLayout,
  };
}

export function isInlineChildElement(child: any, css: CssContext): boolean {
  const childTag = child.openingElement?.name?.name;
  if (typeof childTag !== 'string') return false;
  const childAttrs = new Map<string, any>();
  for (const a of child.openingElement.attributes ?? []) if (a.name) childAttrs.set(a.name.name, a);
  if (childAttrs.has('popover')) return false;
  const childInline = parseInlineStyle(childAttrs.get('style'));
  const childClass = extractStaticClassBranches(childAttrs.get('class') ?? childAttrs.get('className'));
  let childDisplay = childInline.display;
  if (!childDisplay && childClass?.length === 1) {
    for (const tok of childClass[0].tokens) {
      const eff = resolveTailwindToken(tok, css.tailwindPrefix);
      if (eff.display) childDisplay = eff.display;
    }
  }
  return (
    childDisplay === 'inline-flex' ||
    childDisplay === 'inline-block' ||
    childDisplay === 'inline' ||
    (childTag === 'button' && (!childDisplay || childDisplay === 'inline-block' || childDisplay === 'inline-flex'))
  );
}

/** Check whether an unconverted element still establishes a known flex or inline-block-flow layout for children. */
export function layoutForUnconvertedParent(node: any, css: CssContext): ParentLayout {
  const attrs = new Map<string, any>();
  for (const a of node.openingElement?.attributes ?? []) if (a.name) attrs.set(a.name.name, a);
  const inline = parseInlineStyle(attrs.get('style'));
  if (
    inline.display === 'flex' ||
    inline.display === 'inline-flex' ||
    inline.display === 'grid' ||
    inline.display === 'inline-grid'
  ) {
    return 'already-flex';
  }
  const cls = extractStaticClassBranches(attrs.get('class') ?? attrs.get('className'));
  if (cls?.length === 1) {
    for (const tok of cls[0].tokens) {
      const eff = resolveTailwindToken(tok, css.tailwindPrefix);
      if (
        eff.display === 'flex' ||
        eff.display === 'inline-flex' ||
        eff.display === 'grid' ||
        eff.display === 'inline-grid'
      ) {
        return 'already-flex';
      }
    }
  }
  if (hasMultipleInlineChildren(node, css)) return 'inline-block-flow';
  // If an unconverted parent matches an uncertain `all` or `display` rule (e.g. `all: unset` -> `display: inline`),
  // child buttons cannot safely assume block/flex parent sizing.
  const tagName = (node.openingElement?.name?.name ?? '').toLowerCase();
  const tokens = new Set(cls?.length === 1 ? cls[0].tokens : []);
  for (const rule of css.uncertainRules) {
    if (!rule.props.has('all') && !rule.props.has('display')) continue;
    const classOk = rule.classes.size === 0 || [...rule.classes].some((c) => tokens.has(c));
    const tagOk = rule.tags.size === 0 || rule.tags.has(tagName);
    if (rule.universal || (classOk && tagOk && rule.ids.size === 0 && rule.attrs.size === 0)) {
      return 'inline-block-flow';
    }
  }
  return 'unknown';
}

/** Check whether an unconverted block container has 2+ inline-flow direct children. */
export function hasMultipleInlineChildren(node: any, css: CssContext): boolean {
  const elements = (node.children ?? []).filter((c: any) => c.type === 'JSXElement');
  let inlineChildren = 0;
  for (const child of elements) {
    if (isInlineChildElement(child, css)) inlineChildren++;
  }
  return inlineChildren >= 2;
}

function hasCollapsingMarginDescendant(node: any, css: CssContext): boolean {
  for (const child of node.children ?? []) {
    if (child.type !== 'JSXElement') continue;
    const childTag = child.openingElement?.name?.name;
    if (typeof childTag !== 'string') continue;
    const isHeading = /^h[1-6]$/.test(childTag);
    const isPara = childTag === 'p';
    if ((isHeading && !css.preflight && !css.headingReset) || (isPara && !css.preflight && !css.paragraphReset)) {
      return true;
    }
    if (['div', 'section', 'header', 'footer', 'main', 'nav', 'article', 'aside'].includes(childTag)) {
      if (layoutForUnconvertedParent(child, css) !== 'already-flex' && hasCollapsingMarginDescendant(child, css)) {
        return true;
      }
    }
  }
  return false;
}

/** Check whether converting a non-flex block container to a flex-column `<view>` would alter inline flow or margin collapsing. */
export function blockToFlexColumnHazard(
  node: any,
  analysis: Extract<ElementStyleAnalysis, { uncertain: false }>,
  css: CssContext,
  hasWritableBlockRule: boolean,
): string | null {
  if (hasWritableBlockRule) return null;
  if (analysis.display && analysis.display !== 'block') return null;
  const elements = (node.children ?? []).filter((c: any) => c.type === 'JSXElement');
  if (!elements.length) return null;

  if (hasMultipleInlineChildren(node, css)) {
    return 'lays out multiple inline children horizontally in block flow; wrap them in a flex-row View';
  }
  if (hasCollapsingMarginDescendant(node, css)) {
    return 'contains heading or paragraph children whose vertical margins collapse in block flow but not in a flex View';
  }
  return null;
}

function formatStyleValue(value: string | number): string {
  return typeof value === 'number' ? String(value) : "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
}

function formatStyleEntries(entries: [string, string | number][]): string {
  return entries.map(([key, value]) => key + ': ' + formatStyleValue(value)).join(', ');
}

function insertTailwindIntoLiteral(source: string, literal: ClassLiteralSpan, classes: string[]): Edit {
  const innerStart = literal.start + 1;
  const inner = source.slice(innerStart, literal.end - 1);
  const tokens = splitTokens(inner);
  const toAdd = classes.filter((cls) => !tokens.includes(cls));
  if (!toAdd.length) return { start: innerStart, end: innerStart, text: '' };
  const flexMatch = /(?:^|\s)((?:inline-)?flex)(?=\s|$)/.exec(inner);
  if (flexMatch && toAdd.includes('flex-row')) {
    const pos = innerStart + flexMatch.index + flexMatch[0].length;
    return { start: pos, end: pos, text: ' ' + toAdd.join(' ') };
  }
  const prefix = inner.trim() ? toAdd.join(' ') + ' ' : toAdd.join(' ');
  return { start: innerStart, end: innerStart, text: prefix };
}

export function planDefaultStyleEdits(
  source: string,
  node: any,
  analysis: Extract<ElementStyleAnalysis, { uncertain: false }>,
  coveredByCss: Set<string>,
): Edit[] {
  const edits: Edit[] = [];
  if (!analysis.uniformDefaults) {
    for (const branch of analysis.branches) {
      const remaining = Object.entries(branch.defaults).filter(([k]) => !coveredByCss.has(k));
      if (!remaining.length || !branch.literal) continue;
      const edit = insertTailwindIntoLiteral(
        source,
        branch.literal,
        remaining.map(([k, v]) => TAILWIND_DEFAULTS.get(k + ':' + v)!),
      );
      if (edit.text) edits.push(edit);
    }
    return edits;
  }

  const remaining = Object.entries(analysis.uniformDefaults).filter(([k]) => !coveredByCss.has(k));
  if (!remaining.length) return edits;

  const canEmitTailwind = analysis.usesTailwind && analysis.branches.every((b) => b.literal !== null);
  const twClasses: string[] = [];
  const inlineEntries: [string, string | number][] = [];
  for (const [key, value] of remaining) {
    const tw = canEmitTailwind ? TAILWIND_DEFAULTS.get(key + ':' + value) : undefined;
    if (tw) twClasses.push(tw);
    else inlineEntries.push([key, value]);
  }

  if (twClasses.length) {
    for (const branch of analysis.branches) {
      if (!branch.literal) continue;
      const edit = insertTailwindIntoLiteral(source, branch.literal, twClasses);
      if (edit.text) edits.push(edit);
    }
  }

  if (inlineEntries.length) {
    const formatted = formatStyleEntries(inlineEntries);
    if (analysis.styleObject) {
      const obj = analysis.styleObject;
      if (!obj.properties.length) {
        edits.push({ start: obj.start + 1, end: obj.end - 1, text: ' ' + formatted + ' ' });
      } else {
        const afterBrace = source[obj.start + 1] === ' ';
        edits.push({
          start: obj.start + 1,
          end: obj.start + 1,
          text: ' ' + formatted + (afterBrace ? ',' : ', '),
        });
      }
    } else {
      const opening = node.openingElement;
      let pos = opening.end - (opening.selfClosing ? 2 : 1);
      if (opening.selfClosing && source[pos - 1] === ' ') pos--;
      edits.push({ start: pos, end: pos, text: ' style={{ ' + formatted + ' }}' });
    }
  }
  return edits;
}
