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
// than pass it on: every attribute is a named host prop or a direct
// alias like `nativeID`, with no conflicting names. Anything else keeps the component, which the fail-closed
// checks still see: a spread, a `ref` (the View's ViewRef), a `key`, `children` as an attribute,
// an attribute the component does not take, a namespace import (`<Bake.View>`), `Image`. A file
// that uses the imported name anywhere but in a tag (`const Box = View`, a local `View`) is left
// alone for that name. Scoped styles keep imported components intact. Lowercase primitives
// that become components carry the template's scope through their class prop. The edits
// never add or remove a line.
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import {
  authoringError,
  authoringIssue,
  checkElement,
  elementRefIssues,
  parseSync,
  patternNames,
  pressableStyleDisplayWarnings,
  UI_COMPONENTS,
} from 'bake-native/compiler';
import { fileURLToPath } from 'node:url';
import { overlapsStyle } from '@bake-native/core/host';
import { primitiveName, primitiveTags } from '../src/native-primitives.js';
import { aliasEdits, intrinsicComponent, type PrimitiveUse } from './primitive-aliases.ts';
import { asFragments } from './refused-tags.ts';

// Renderer templates implement the primitives with real DOM controls on the web.
const rendererSource = fileURLToPath(new URL('../src/', import.meta.url)).replaceAll('\\', '/');

type ViewComponent = 'View' | 'Text';

const PACKAGES = new Set(['@bake-native/octane', 'react-native']);
const OCTANE_SCOPED_PRIMITIVES = new Set([
  ...[...primitiveTags.keys()].filter((name) => name !== 'Svg'),
  'SafeAreaView',
  'TouchableOpacity',
  'TouchableHighlight',
  'ImageBackground',
  'Overlay',
  'Chart',
  'KeyboardAvoidingView',
  'KeyboardStickyView',
  'KeyboardAwareScrollView',
  'KeyboardToolbar',
]);
const RN_SCOPED_PRIMITIVES = new Set([
  'View',
  'Text',
  'Image',
  'ScrollView',
  'SectionList',
  'TextInput',
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'SafeAreaView',
  'Switch',
  'ActivityIndicator',
  'Modal',
  'KeyboardAvoidingView',
  'ImageBackground',
]);
// Derived directly from @bake-native/compiler's UI_COMPONENTS table (currently Picker, Slider).
const UI_SCOPED_COMPONENTS = new Set(
  Object.entries(UI_COMPONENTS as Record<string, { props: string[] }>)
    .filter(([, spec]) => spec.props.includes('class') || spec.props.includes('className'))
    .map(([name]) => name),
);
export const SCOPED_COMPONENTS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  '@bake-native/octane': OCTANE_SCOPED_PRIMITIVES,
  'react-native': RN_SCOPED_PRIMITIVES,
  '@bake-native/octane/ui': UI_SCOPED_COMPONENTS,
  '@bake-native/octane/ui/swift-ui': new Set(['Host', 'BakeView']),
});
const HOST: Record<ViewComponent, { native: string; web: string }> = {
  View: { native: 'bake-container', web: 'div' },
  Text: { native: 'bake-text', web: 'span' },
};
// The component's prop and the host attribute it sets (view.tsrx).
const ATTRIBUTES: Record<string, string> = {
  class: 'class',
  style: 'style',
  nativeID: 'id',
  accessibilityHint: 'aria-description',
  accessibilityRole: 'role',
  testID: 'data-testid',
  accessibilityLabel: 'aria-label',
};

const STANDARD_ATTRIBUTES = new Set([
  'id',
  'tabIndex',
  'role',
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onPointerEnter',
  'onPointerLeave',
  'onAnimationStart',
  'onAnimationEnd',
  'onTransitionEnd',
  'onScroll',
  'onWheel',
  'onKeyDown',
  'onKeyUp',
  'onFocus',
  'onBlur',
  'onClick',
]);

function hostAttribute(name: string): string | undefined {
  if (Object.hasOwn(ATTRIBUTES, name)) return ATTRIBUTES[name];
  if (STANDARD_ATTRIBUTES.has(name) || name.startsWith('data-') || name.startsWith('aria-')) return name;
}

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
    const names: Record<string, number> = {};
    for (const p of expr.properties ?? []) {
      if (p.type !== 'Property' || p.computed) return false;
      const key = p.key?.name ?? p.key?.value;
      if (RN_STYLE_KEYS.has(key)) return false;
      // Two names for one side: the component writes them in source order.
      if (overlapsStyle(names, key)) return false;
      names[key] = 1;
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

// Inline accessibility values can join the host plan without evaluating a
// getter twice. Other expressions still go through the component.
function valueFields(attribute: any) {
  const obj = attribute.value?.expression;
  if (obj?.type !== 'ObjectExpression') return null;
  const fields: { name: string; value: any }[] = [];
  for (const prop of obj.properties) {
    if (prop.type !== 'Property' || prop.computed || prop.method || prop.kind !== 'init') return null;
    const key = prop.key.name ?? prop.key.value;
    if (!['min', 'max', 'now', 'text'].includes(key)) return null;
    fields.push({ name: 'aria-value' + key, value: prop.value });
  }
  return fields;
}

function passesThrough(opening: any): boolean {
  const targets = new Set<string>();
  for (const a of opening.attributes ?? []) {
    if (a.type !== 'JSXAttribute' || a.name?.type !== 'JSXIdentifier') return false;
    if (a.name.name === 'accessibilityValue') {
      const fields = valueFields(a);
      if (!fields) return false;
      for (const { name } of fields) {
        if (targets.has(name)) return false;
        targets.add(name);
      }
      continue;
    }
    const target = hostAttribute(a.name.name);
    if (!target || targets.has(target)) return false;
    targets.add(target);
    if (
      a.name.name === 'accessibilityRole' &&
      (typeof a.value?.value !== 'string' || ['header', 'image', 'adjustable'].includes(a.value.value))
    )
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

/**
 * Classify the tags Octane will see, keyed by the original opening nodes for diagnostics.
 * `isView` is true for every built-in `View` or `Text`, also for one that stays a component.
 */
export function classifyTags(program: any, target?: string) {
  const { hosts, aliases, views } = analyzeViews(program, target);
  const rewritten = new Map<any, boolean>();
  for (const { element } of hosts) rewritten.set(element.openingElement, false);
  for (const { element, hostTag } of aliases) rewritten.set(element.openingElement, !hostTag);
  const isComponent = ({ openingElement }: any): boolean => {
    const component = rewritten.get(openingElement);
    if (component !== undefined) return component;
    const tag = openingElement?.name;
    if (tag?.type === 'JSXMemberExpression' || tag?.type === 'JSXExpressionContainer') return true;
    return typeof tag?.name === 'string' && !/^[a-z]/.test(tag.name) && !tag.name.includes('-');
  };
  return { isComponent, isView: ({ openingElement }: any): boolean => views.has(openingElement) };
}

// A host plan lists its listeners by name even when the value is undefined.
// Drop an explicitly disabled platform binding before Octane creates the plan.
function omittedOnTarget(attr: any, target: string): boolean {
  if (attr.type !== 'JSXAttribute' || attr.name?.name !== 'onWheel') return false;
  const expr = attr.value?.expression;
  if (
    expr?.type !== 'ConditionalExpression' ||
    expr.consequent?.operator !== 'void' ||
    expr.consequent.argument?.value !== 0
  )
    return false;
  const test = expr.test;
  if (test?.type !== 'BinaryExpression' || test.operator !== '===' || test.right?.value !== target) return false;
  const env = test.left?.object;
  return (
    test.left?.property?.name === 'BAKE_TARGET' &&
    !test.left.computed &&
    env?.property?.name === 'env' &&
    !env.computed &&
    env.object?.type === 'MetaProperty' &&
    env.object.meta?.name === 'import' &&
    env.object.property?.name === 'meta'
  );
}

function report(error: Error, refuse?: Authoring['refuse']): void {
  if (!refuse) throw error;
  refuse(error);
}

interface Authoring {
  warn?: (message: string) => void;
  /** `css` stands at `offset` of `source`. */
  checkCss?: (css: string, source: string, offset: number) => void;
  /** Takes each refused place, so that one build reports them all. Without it the first one is thrown. */
  refuse?: (error: Error) => void;
  /** For an analysis only: `View` and `Text` become elements in a file with a `<style>` too, as without one. */
  ignoreStyles?: boolean;
  /** Compiles the result, or throws. With `refuse`: the compiler stops at its first error, which can be a refused tag. */
  compile?: (code: string) => unknown;
}

type ScopedNamespace = { source: string; components: ReadonlySet<string> };

function collectShadowNames(n: any): string[] {
  const names: string[] = [];
  for (const param of n.params ?? []) patternNames(param, names);
  if (n.type === 'FunctionExpression' && n.id) patternNames(n.id, names);
  if (n.type === 'CatchClause' && n.param) patternNames(n.param, names);
  if (n.type === 'JSXForExpression') {
    for (const decl of n.left?.declarations ?? []) patternNames(decl.id, names);
    if (n.index) patternNames(n.index, names);
  }
  if (n.type === 'ForInStatement' || n.type === 'ForOfStatement' || n.type === 'ForStatement') {
    const decls = n.left?.declarations ?? n.init?.declarations;
    for (const decl of decls ?? []) patternNames(decl.id, names);
  }
  if ((n.type === 'BlockStatement' || n.type === 'JSXCodeBlock') && Array.isArray(n.body)) {
    for (const stmt of n.body) {
      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') patternNames(stmt.id, names);
      if (stmt.type === 'VariableDeclaration') for (const decl of stmt.declarations) patternNames(decl.id, names);
    }
  }
  return names;
}

function resolveScopedMember(
  tagName: any,
  namespaces: ReadonlyMap<string, ScopedNamespace>,
): { source: string; prop: string } | null {
  if (
    tagName?.type !== 'JSXMemberExpression' ||
    tagName.object?.type !== 'JSXIdentifier' ||
    tagName.property?.type !== 'JSXIdentifier'
  ) {
    return null;
  }
  const ns = namespaces.get(tagName.object.name);
  if (!ns) return null;
  const prop = tagName.property.name;
  if (!ns.components.has(prop) && !(ns.source === '@bake-native/octane' && prop === 'Svg')) return null;
  return { source: ns.source, prop };
}

function analyzeViews(
  program: any,
  target?: string,
  hostMarkup = false,
  app?: Authoring & { file: string; code: string; refused: any[] },
) {
  const hostProps: { primitive: string; attrs: any[] }[] = [];
  function recordBindings(opening: any, primitive?: string) {
    if (!app || target === 'web' || !primitive) return;
    const attrs = opening.attributes.filter(
      (a: any) => !a.name || a.name.name === 'ref' || /^on[A-Z]/.test(a.name.name),
    );
    if (attrs.length)
      hostProps.push({
        primitive,
        attrs: attrs.map((a: any) => ({ name: a.name?.name, value: a.argument ?? a.value?.expression, node: a })),
      });
  }
  const importedTags = new Map<string, string>();
  const importedPrimitives = new Set<string>();
  const importedNamespaces = new Map<string, ScopedNamespace>();

  const svgAliases: PrimitiveUse[] = [];
  const memberScopedElements: any[] = [];
  const views = new Set<any>();
  const warned = new Set<string>();
  const omitted: any[] = [];
  const locals = new Map<string, ViewComponent>();
  const bindings = new Set<string>();
  for (const s of program.body) {
    if (s.type !== 'ImportDeclaration') continue;
    for (const sp of s.specifiers) bindings.add(sp.local.name);
    if (s.importKind === 'type') continue;
    const source = s.source.value;
    const scopedSet = Object.hasOwn(SCOPED_COMPONENTS, source) ? SCOPED_COMPONENTS[source] : undefined;
    const isHostPackage = PACKAGES.has(source);
    if (!scopedSet && !isHostPackage) continue;
    for (const sp of s.specifiers) {
      if (sp.type === 'ImportNamespaceSpecifier') {
        if (sp.importKind !== 'type' && scopedSet) {
          importedNamespaces.set(sp.local.name, { source, components: scopedSet });
        }
        continue;
      }
      if (sp.type !== 'ImportSpecifier' || sp.importKind === 'type') continue;
      if (source === '@bake-native/octane') {
        const tag = primitiveTags.get(sp.imported.name);
        if (tag) importedTags.set(sp.local.name, tag);
      }
      if (scopedSet?.has(sp.imported.name)) importedPrimitives.add(sp.local.name);
      if (isHostPackage && Object.hasOwn(HOST, sp.imported.name))
        locals.set(sp.local.name, sp.imported.name as ViewComponent);
    }
  }
  const uses: { element: any; inScope: boolean; importedPrimitive: boolean }[] = [];
  let scoped = false;
  const visit = (
    n: any,
    inScope = false,
    inSvg = false,
    tags = importedTags,
    prims = importedPrimitives,
    namespaces = importedNamespaces,
  ): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c, inScope, inSvg, tags, prims, namespaces);
      return;
    }
    if (n.type === 'ImportDeclaration') return;
    if (tags.size || prims.size || namespaces.size) {
      const names = collectShadowNames(n);
      if (names.length) {
        if (names.some((name) => tags.has(name))) {
          tags = new Map(tags);
          for (const name of names) tags.delete(name);
        }
        if (names.some((name) => prims.has(name))) {
          prims = new Set(prims);
          for (const name of names) prims.delete(name);
        }
        if (names.some((name) => namespaces.has(name))) {
          namespaces = new Map(namespaces);
          for (const name of names) namespaces.delete(name);
        }
      }
    }
    // The name outside a tag: a value use or another binding of it. The tags stay components.
    if (n.type === 'Identifier') {
      bindings.add(n.name);
      locals.delete(n.name);
      return;
    }
    // A scoped `<style>` block (the parser's own node for it).
    if (n.type === 'JSXStyleElement') {
      app?.checkCss?.(n.css, app.code, app.code.indexOf(n.css, n.start));
      scoped = !app?.ignoreStyles;
      return;
    }
    if (n.type === 'JSXElement' && n.openingElement?.name?.type === 'JSXIdentifier') {
      if (target && /^bake-/.test(n.openingElement.name.name)) {
        for (const attr of n.openingElement.attributes) if (omittedOnTarget(attr, target)) omitted.push(attr);
      }
      const name = n.openingElement.name.name;
      if (app && /^[a-z]/.test(name)) {
        const issue = authoringIssue(name, inSvg);
        if (issue) {
          report(authoringError(issue, app.file, app.code, n.start, n.start), app.refuse);
          app.refused.push(n);
        }
      }
      const tag = tags.get(name);
      if (!inSvg)
        recordBindings(
          n.openingElement,
          tag ? primitiveName(tag) : /^[a-z]/.test(name) ? intrinsicComponent(n.openingElement) : undefined,
        );
      if (app?.warn && tag && !warned.has(name)) {
        // The TSRX parser drops type arguments from the opening node.
        const generic = tag === 'list' && /^\s*</.test(app.code.slice(n.openingElement.name.end));
        if (!generic) {
          warned.add(name);
          app.warn(`${app.file}:${app.code.slice(0, n.start).split('\n').length}: prefer <${tag}> to <${name}>.`);
        }
      }
      if (app?.warn && (name === 'pressable' || tag === 'pressable')) {
        for (const item of pressableStyleDisplayWarnings(n.openingElement)) {
          app.warn(`${app.file}:${app.code.slice(0, item.start).split('\n').length}: ${item.message}`);
        }
      }
      if (tag === 'svg') svgAliases.push({ element: n, component: 'Svg', hostTag: 'svg', scoped: false });
      else if (!inSvg && name !== 'svg') uses.push({ element: n, inScope, importedPrimitive: prims.has(name) });
    } else if (n.type === 'JSXElement' && n.openingElement?.name?.type === 'JSXMemberExpression') {
      const member = resolveScopedMember(n.openingElement.name, namespaces);
      if (!inSvg && member?.source === '@bake-native/octane')
        recordBindings(n.openingElement, primitiveName(member.prop));
      if (app?.warn && member?.source === '@bake-native/octane' && member.prop === 'Pressable') {
        for (const item of pressableStyleDisplayWarnings(n.openingElement)) {
          app.warn(`${app.file}:${app.code.slice(0, item.start).split('\n').length}: ${item.message}`);
        }
      }
      if (!inSvg && member && PACKAGES.has(member.source) && Object.hasOwn(HOST, member.prop))
        views.add(n.openingElement);
      if (!inSvg && inScope && member) {
        memberScopedElements.push(n);
      }
    }
    for (const k in n) {
      if (k === 'parent') continue;
      const c = n[k];
      if (!c || typeof c !== 'object') continue;
      // A standalone style scopes its siblings and their descendants, up to function boundaries.
      const ownScope = k === 'children' && Array.isArray(c) && c.some((child) => child?.type === 'JSXStyleElement');
      const openingName = n.openingElement?.name;
      const name = openingName?.type === 'JSXIdentifier' ? openingName.name : undefined;
      const member = resolveScopedMember(openingName, namespaces);
      const memberIsSvg = member?.source === '@bake-native/octane' && member.prop === 'Svg';
      const svg =
        inSvg ||
        (k === 'children' &&
          (name === 'svg' || tags.get(name) === 'svg' || (name === 'Svg' && !bindings.has(name)) || memberIsSvg));
      visit(
        c,
        ownScope || (inScope && !/Function(Expression|Declaration)$/.test(n.type)),
        svg,
        tags,
        prims,
        namespaces,
      );
    }
  };
  visit(program);
  if (app && hostProps.length) {
    const issues = elementRefIssues(program, new Set(), [], undefined, undefined, hostProps, target);
    const errors = issues.map((issue) => authoringError(issue, app.file, app.code, issue.start, null));
    if (app.refuse) errors.forEach(app.refuse);
    // A plugin can throw one error only: it carries the others of this file for the report.
    else if (errors.length) throw Object.assign(errors[0], { more: errors.slice(1) });
  }
  const hosts: { element: any; component: ViewComponent }[] = [];
  const aliases: PrimitiveUse[] = svgAliases;
  const scopedElements: any[] = [...memberScopedElements];
  for (const { element, inScope, importedPrimitive } of uses) {
    const opening = element.openingElement;
    const name = opening.name.name;
    if (hostMarkup && /^[a-z]/.test(name)) continue;
    const imported = locals.get(name);
    const component = imported ?? (bindings.has(name) && /^[A-Z]/.test(name) ? undefined : intrinsicComponent(opening));
    if (!component) {
      if (inScope && importedPrimitive) scopedElements.push(element);
      continue;
    }
    if (component === 'View' || component === 'Text') views.add(opening);
    // Web Text infers a heading from aria-level. A bare span cannot do that.
    const needsTextRole =
      target === 'web' && component === 'Text' && opening.attributes.some((a: any) => a.name?.name === 'aria-level');
    if (!scoped && !needsTextRole && (component === 'View' || component === 'Text') && passesThrough(opening))
      hosts.push({ element, component });
    else if (!imported)
      aliases.push({
        element,
        component,
        hostTag: component === 'Svg' ? 'svg' : undefined,
        scoped: inScope && /^[a-z]/.test(name),
      });
    else if (inScope && importedPrimitive) scopedElements.push(element);
  }
  return { hosts, aliases, views, omitted, scopedElements };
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
  authoring: Authoring | null = {},
): { code: string; count: number } | null {
  const refused: any[] = [];
  const lowered = lower(code, file, target, markWebViews, authoring, refused);
  if (!refused.length || !authoring?.compile) return lowered;
  try {
    authoring.compile(lowered?.code ?? code);
    return lowered;
  } catch {
    // Without the refused tags the compiler says only what else is wrong in this file.
    const rest = asFragments(code, refused);
    const { ignoreStyles } = authoring;
    return lower(rest, file, target, markWebViews, { refuse() {}, ignoreStyles }, []) ?? { code: rest, count: 0 };
  }
}

function lower(
  code: string,
  file: string,
  target: string,
  markWebViews: boolean,
  authoring: Authoring | null,
  refused: any[],
): { code: string; count: number } | null {
  if (!code.includes('<') || file.endsWith('.web.tsrx')) return null;
  const parsed = parseSync(file, code, { lang: 'tsrx' });
  if (parsed.errors?.length) return null;
  const path = file.replaceAll('\\', '/');
  const hostMarkup = authoring === null || path.startsWith(rendererSource);
  const app = !hostMarkup && authoring ? { ...authoring, file, code, refused } : undefined;
  const { hosts, aliases, omitted, scopedElements } = analyzeViews(parsed.program, target, hostMarkup, app);
  if (!hosts.length && !aliases.length && !omitted.length && !scopedElements.length) return null;
  const kind = target === 'web' ? 'web' : 'native';
  for (const { element } of aliases) {
    const opening = element.openingElement;
    if (opening.name.name !== 'input') continue;
    const type = opening.attributes.find((a: any) => a.name?.name === 'type');
    if (!type) continue;
    const value = (type.value?.expression ?? type.value)?.value;
    if (value === 'text') continue;
    const [issue] = checkElement('input', [['type', value ?? null]], [], target);
    report(authoringError(issue, file, code, type.start, element.start), authoring?.refuse);
  }
  const edits = aliasEdits(aliases, code, parsed.program, scopedElements);
  for (const attr of omitted)
    edits.push([attr.start, attr.end, code.slice(attr.start, attr.end).replace(/[^\n]/g, '')]);
  for (const { element, component } of hosts) {
    const opening = element.openingElement;
    const tag = HOST[component][kind];
    const marker = markWebViews && kind === 'web' && component === 'View' ? ' data-bn-view=""' : '';
    edits.push([opening.name.start, opening.name.end, tag + marker]);
    if (element.closingElement) edits.push([element.closingElement.name.start, element.closingElement.name.end, tag]);
    for (const a of opening.attributes) {
      if (a.name.name === 'accessibilityValue') {
        const fields = valueFields(a)!;
        const text = fields.map(({ name, value }) => name + '={' + code.slice(value.start, value.end) + '}').join(' ');
        const lines = code.slice(a.start, a.end).split('\n').length - text.split('\n').length;
        edits.push([a.start, a.end, text + '\n'.repeat(lines)]);
        continue;
      }
      const to = hostAttribute(a.name.name)!;
      if (to !== a.name.name) edits.push([a.name.start, a.name.end, to]);
    }
  }
  let out = code;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
  return { code: out, count: hosts.length + aliases.length + scopedElements.length };
}
