// Built-in views as host elements (`bake build`, `bake dev`, `bake aot`).
//
// `View` and `Text` of @bake-native/octane are components that render one host element and pass
// their props on to it (packages/octane/src/view.tsrx). As a component each one costs a call, a props
// object and a template plan of its own per instance, and it splits the template around it: a row
// of eleven views is twelve plans where the same row in HTML is one.
//
// This rewrite puts the host element in the place of the component before Octane compiles the
// file, so a view joins the template plan it is written in:
//
//   <View class="row" nativeID={id}>…</View>   →   <bake-container class="row" id={id}>…</bake-container>
//   <Text class="name">{name}</Text>            →   <bake-text class="name">{name}</bake-text>
//
// (`div` and `span` on the web.) A use is rewritten only when the component would do nothing more
// than pass it on: every attribute is one of `class`, `style`, `nativeID`, `testID` and
// `accessibilityLabel`, written by name. Anything else keeps the component, which the fail-closed
// checks still see: a spread, a `ref` (the View's ViewRef), a `key`, `children` as an attribute,
// an attribute the component does not take, a namespace import (`<Bake.View>`), `Image`. A file
// that uses the imported name anywhere but in a tag (`const Box = View`, a local `View`) is left
// alone for that name. So is a file with a scoped `<style>` block: Octane adds the block's scope
// class to the host elements of a template and not to a component's `class` prop, so the rewrite
// would change which of its rules match. The edits never add or remove a line.
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { parseSync } from 'bake-native/compiler';
import { aliasEdits, intrinsicComponent, type PrimitiveUse } from './primitive-aliases.ts';

type ViewComponent = 'View' | 'Text';

const PACKAGES = new Set(['@bake-native/octane', 'react-native']);
const HOST: Record<ViewComponent, { native: string; web: string }> = {
  View: { native: 'bake-container', web: 'div' },
  Text: { native: 'bake-text', web: 'span' },
};
// The component's prop and the host attribute it sets (view.tsrx).
const ATTRIBUTES: Record<string, string> = {
  class: 'class',
  style: 'style',
  nativeID: 'id',
  testID: 'data-testid',
  accessibilityLabel: 'aria-label',
};

const RN_STYLE_KEYS = new Set([
  'paddingHorizontal',
  'paddingVertical',
  'marginHorizontal',
  'marginVertical',
  'flex',
  'textDecorationLine',
  'shadowColor',
  'shadowOffset',
  'shadowRadius',
  'shadowOpacity',
  'elevation',
]);

function isPassThroughStyle(attr: any): boolean {
  const value = attr.value;
  if (!value) return true;
  if (value.type === 'Literal') return true;
  if (value.type !== 'JSXExpressionContainer') return false;
  const expr = value.expression;
  // RN style arrays, StyleSheet.create member lookups, or dynamic style identifiers may contain RN
  // shorthands (paddingHorizontal, flex, numeric fontSize) that the View/Text component normalizes.
  if (expr?.type === 'ObjectExpression') {
    for (const p of expr.properties ?? []) {
      if (p.type !== 'Property' || p.computed) return false;
      const key = p.key?.name ?? p.key?.value;
      if (RN_STYLE_KEYS.has(key)) return false;
      if (
        (key === 'fontSize' || key === 'lineHeight') &&
        p.value?.type === 'Literal' &&
        typeof p.value.value === 'number'
      )
        return false;
      if (key === 'fontFamily' && p.value?.type === 'Literal' && p.value.value === 'System') return false;
      if (key === 'textAlign' && p.value?.type === 'Literal' && p.value.value === 'auto') return false;
    }
    return true;
  }
  return false;
}

function passesThrough(opening: any): boolean {
  for (const a of opening.attributes ?? []) {
    if (a.type !== 'JSXAttribute' || a.name?.type !== 'JSXIdentifier' || !Object.hasOwn(ATTRIBUTES, a.name.name))
      return false;
    if (a.name.name === 'style' && !isPassThroughStyle(a)) return false;
  }
  return true;
}

/**
 * The `View` and `Text` uses of a parsed .tsrx `program` that the build turns into host elements:
 * `[{ element, component }]` (the JSXElement and 'View' or 'Text'), in source order. The AOT check
 * reads the same list, so it judges a use as the compiler will see it.
 */
export function passThroughViews(program: any) {
  return analyzeViews(program).hosts;
}

function analyzeViews(program: any) {
  const locals = new Map<string, ViewComponent>();
  const bindings = new Set<string>();
  for (const s of program.body) {
    if (s.type !== 'ImportDeclaration') continue;
    for (const sp of s.specifiers) bindings.add(sp.local.name);
    if (!PACKAGES.has(s.source.value) || s.importKind === 'type') continue;
    for (const sp of s.specifiers) {
      if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && Object.hasOwn(HOST, sp.imported.name))
        locals.set(sp.local.name, sp.imported.name as ViewComponent);
    }
  }
  const uses: any[] = [];
  let scoped = false;
  const visit = (n: any): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c);
      return;
    }
    if (n.type === 'ImportDeclaration') return;
    // The name outside a tag: a value use or another binding of it. The tags stay components.
    if (n.type === 'Identifier') {
      bindings.add(n.name);
      locals.delete(n.name);
      return;
    }
    // A scoped `<style>` block (the parser's own node for it).
    if (n.type === 'JSXStyleElement') {
      scoped = true;
      return;
    }
    if (n.type === 'JSXElement' && n.openingElement?.name?.type === 'JSXIdentifier') {
      const name = n.openingElement.name.name;
      if (name === 'svg') return;
      uses.push(n);
      if (name === 'Svg') return;
    }
    for (const k in n) {
      if (k === 'parent') continue;
      const c = n[k];
      if (c && typeof c === 'object') visit(c);
    }
  };
  visit(program);
  const hosts: { element: any; component: ViewComponent }[] = [];
  const aliases: PrimitiveUse[] = [];
  for (const element of uses) {
    const opening = element.openingElement;
    const name = opening.name.name;
    const imported = locals.get(name);
    const component = imported ?? (bindings.has(name) && /^[A-Z]/.test(name) ? undefined : intrinsicComponent(opening));
    if (!component) continue;
    if (!scoped && (component === 'View' || component === 'Text') && passesThrough(opening))
      hosts.push({ element, component });
    else if (!imported) aliases.push({ element, component });
  }
  return { hosts, aliases };
}

/**
 * `code` (a .tsrx source) with its pass-through `View` and `Text` uses as host elements of
 * `target` ('web' or a native target): `{ code, count }`, or null when nothing changes.
 */
export function lowerViews(
  code: string,
  file: string,
  target: string,
  markWebViews = false,
): { code: string; count: number } | null {
  if (!code.includes('<')) return null;
  const parsed = parseSync(file, code, { lang: 'tsrx' });
  if (parsed.errors?.length) return null;
  const { hosts, aliases } = analyzeViews(parsed.program);
  if (!hosts.length && !aliases.length) return null;
  const kind = target === 'web' ? 'web' : 'native';
  const edits = aliasEdits(aliases, code, parsed.program);
  for (const { element, component } of hosts) {
    const opening = element.openingElement;
    const tag = HOST[component][kind];
    const marker = markWebViews && kind === 'web' && component === 'View' ? ' data-bn-view=""' : '';
    edits.push([opening.name.start, opening.name.end, tag + marker]);
    if (element.closingElement) edits.push([element.closingElement.name.start, element.closingElement.name.end, tag]);
    for (const a of opening.attributes) {
      const to = ATTRIBUTES[a.name.name];
      if (to !== a.name.name) edits.push([a.name.start, a.name.end, to]);
    }
  }
  let out = code;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
  return { code: out, count: hosts.length + aliases.length };
}
