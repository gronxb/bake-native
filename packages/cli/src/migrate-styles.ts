import { type CssContext, camelCaseProperty, parseCssContext, resolveTailwindToken } from './migrate-css-context.ts';
import {
  type Declarations,
  type MigrationContext,
  type Primitive,
  flexUtility,
  migrationDefaults,
  migrationSources,
} from './migrate-defaults.ts';

export { parseCssContext, resolveTailwindToken, type CssContext };
export type ParentLayout = 'unknown' | 'flex-row' | 'stretch-column' | 'nonstretch-column';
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
  ['boxSizing:content-box', 'box-content'],
  ['flexShrink:0', 'shrink-0'],
  ['minWidth:0', 'min-w-0'],
  ['minHeight:0', 'min-h-0'],
  ['position:relative', 'relative'],
  ['alignContent:flex-start', 'content-start'],
]);

const RELEVANT_STYLE_KEYS = new Set([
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
  'borderColor',
  'borderRadius',
  'background',
  'backgroundColor',
  'boxSizing',
]);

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
    const value = staticPrimitive(prop.value);
    if (value === null) continue;
    if (value === undefined) {
      if (RELEVANT_STYLE_KEYS.has(key)) {
        return {
          uncertain: 'has a dynamic ' + rawKey + ' style whose defaults cannot be determined statically',
          authored,
          styleObject: null,
        };
      }
      continue;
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
  flexDirection: string | undefined,
  alignItems: string | undefined,
): ParentLayout {
  const isFlex =
    display === 'flex' ||
    display === 'inline-flex' ||
    target === 'view' ||
    target === 'pressable' ||
    target === 'scroll-view';
  if (!isFlex) return 'unknown';
  const dir = flexDirection ?? (display === 'flex' || display === 'inline-flex' ? 'row' : 'column');
  if (dir === 'row' || dir === 'row-reverse') return 'flex-row';
  return alignItems && alignItems !== 'stretch' && alignItems !== 'normal' ? 'nonstretch-column' : 'stretch-column';
}

export function parentLayoutForPrimitive(node: any, tag: string, css: CssContext): ParentLayout {
  if (!['view', 'View', 'pressable', 'Pressable', 'scroll-view', 'ScrollView'].includes(tag)) return 'unknown';
  const attrs = new Map<string, any>();
  for (const attr of node.openingElement.attributes) if (attr.name) attrs.set(attr.name.name, attr);
  const branches = extractStaticClassBranches(attrs.get('class') ?? attrs.get('className'));
  const style = parseInlineStyle(attrs.get('style'));
  let flexDirection: string | undefined;
  let alignItems = style.alignItems;
  if (branches?.length === 1) {
    const classSet = new Set(branches[0].tokens.map((t) => '.' + t));
    for (const rule of css.rules) {
      if (!rule.selectors.some((s) => classSet.has(s))) continue;
      if (rule.declarations.has('flexDirection')) flexDirection = rule.declarations.get('flexDirection');
      if (rule.declarations.has('alignItems')) alignItems = rule.declarations.get('alignItems');
    }
    for (const token of branches[0].tokens) {
      const eff = resolveTailwindToken(token);
      if (eff.alignItems && !style.alignItems) alignItems = eff.alignItems;
      const flex = flexUtility(token);
      if (flex?.flexDirection) flexDirection = flex.flexDirection;
    }
  }
  const dir = flexDirection ?? 'column';
  if (dir === 'row' || dir === 'row-reverse') return 'flex-row';
  return alignItems && alignItems !== 'stretch' && alignItems !== 'normal' ? 'nonstretch-column' : 'stretch-column';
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
  const attrs = new Map<string, any>();
  for (const attr of node.openingElement.attributes) if (attr.name) attrs.set(attr.name.name, attr);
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
    let display: string | undefined;
    let responsiveDisplay: string | undefined;
    let flexDirection: string | undefined;
    let alignItems: string | undefined;

    if (tagName) {
      for (const rule of css.rules) {
        if (!rule.selectors.some((s) => s === '*' || s === tagName)) continue;
        for (const [k, v] of rule.declarations) {
          authored.add(k);
          if (k === 'display') display = v;
          if (k === 'flexDirection') flexDirection = v;
          if (k === 'alignItems') alignItems = v;
        }
      }
    }

    const classSelectors = new Set(branch.tokens.map((t) => '.' + t));
    for (const token of branch.tokens) {
      if (css.uncertainFlexClasses.has(token) && !inline.display) {
        return {
          uncertain: true,
          reason: 'has class "' + token + '" whose flex display depends on a contextual CSS selector',
          childLayout: 'unknown',
        };
      }
      const eff = resolveTailwindToken(token);
      if (eff.isTailwind) usesTailwind = true;
      if (eff.display) display = eff.display;
      if (eff.responsiveDisplay) responsiveDisplay = eff.responsiveDisplay;
      if (eff.alignItems) alignItems = eff.alignItems;
      for (const k of eff.authored) authored.add(k);
      const flex = flexUtility(token);
      if (flex?.flexDirection) flexDirection = flex.flexDirection;
    }
    for (const rule of css.rules) {
      if (!rule.selectors.some((s) => classSelectors.has(s))) continue;
      for (const [k, v] of rule.declarations) {
        authored.add(k);
        if (k === 'display') display = v;
        if (k === 'flexDirection') flexDirection = v;
        if (k === 'alignItems') alignItems = v;
      }
    }

    for (const k of inline.authored) authored.add(k);
    if (inline.display) display = inline.display;
    if (inline.alignItems) alignItems = inline.alignItems;

    const effectiveDisplay = display === 'flex' || display === 'inline-flex' ? display : (responsiveDisplay ?? display);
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
      display: effectiveDisplay,
      inputType,
      losesInlineSizing,
      authored,
      target,
    });
    resolvedBranches.push({ literal: branch.literal, tokens: branch.tokens, defaults, display: effectiveDisplay });
    if (resolvedBranches.length === 1) {
      firstDisplay = effectiveDisplay;
      firstChildLayout = childLayoutOf(
        target,
        effectiveDisplay,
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
