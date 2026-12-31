// Octane primitive syntax checks (View, Text, Image, SafeAreaView) and shared syntax validators.
import {
  hiddenValueError,
  imageFit,
  imageSource,
  isSafeAreaEdge,
  issue,
  safeAreaEdgesGuide,
  unsentEventIssue,
  unusedPropIssue,
} from '@bake-native/core/host';
import { isPropsCall, lit, walkAst } from './ast-utils.ts';
import { walkLive } from './dead-branches.ts';
import { freeReferences, staticPropName } from './scope.ts';
import { isNullishNode } from './guards.ts';

const OCTANE_ARIA_PROPS = [
  'role',
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-description',
  'aria-hidden',
  'aria-live',
  'aria-atomic',
  'aria-busy',
  'aria-checked',
  'aria-disabled',
  'aria-pressed',
  'aria-expanded',
  'aria-selected',
  'aria-current',
  'aria-invalid',
  'aria-required',
  'aria-readonly',
  'aria-haspopup',
  'aria-modal',
  'aria-level',
  'aria-valuemin',
  'aria-valuemax',
  'aria-valuenow',
  'aria-valuetext',
  'aria-controls',
  'aria-orientation',
  'aria-activedescendant',
  'aria-errormessage',
  'aria-roledescription',
];
const OCTANE_EVENT_PROPS = [
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onPointerEnter',
  'onPointerLeave',
  'onAnimationEnd',
  'onTransitionEnd',
  'onScroll',
  'onWheel',
  'onKeyDown',
  'onKeyUp',
  'onFocus',
  'onBlur',
  'onClick',
];
const OCTANE_PRIMITIVE_PROPS = new Set([
  'hidden',
  'children',
  'class',
  'className',
  'style',
  'id',
  'tabIndex',
  'nativeID',
  'testID',
  'accessible',
  'accessibilityLabel',
  'accessibilityHint',
  'accessibilityRole',
  'accessibilityState',
  'accessibilityValue',
  'accessibilityLiveRegion',
  'accessibilityElementsHidden',
  'importantForAccessibility',
  'key',
  ...OCTANE_ARIA_PROPS,
]);
const OCTANE_TEXT_PROPS = new Set([
  ...OCTANE_PRIMITIVE_PROPS,
  'ref',
  'numberOfLines',
  'onPress',
  ...OCTANE_EVENT_PROPS,
]);
const OCTANE_IMAGE_PROPS = new Set(
  [...OCTANE_PRIMITIVE_PROPS]
    .filter((name) => name !== 'children')
    .concat('alt', 'source', 'resizeMode', 'onLoad', 'onError'),
);
// View, Text, and Pressable refs expose ViewRef (setTransform, setOpacity, measureInWindow: view-ref.js).
const OCTANE_VIEW_PROPS = new Set([...OCTANE_PRIMITIVE_PROPS, 'ref', 'onLayout', ...OCTANE_EVENT_PROPS]);
const OCTANE_SAFE_AREA_VIEW_PROPS = new Set([...OCTANE_VIEW_PROPS, 'edges']);

export function checkImageSourceSyntax(node: any): void {
  if (node?.type === 'ArrayExpression') imageSource([]);
  if (node?.type === 'ObjectExpression') {
    const [uri] = node.properties;
    if (
      node.properties.length !== 1 ||
      uri?.type !== 'Property' ||
      uri.kind !== 'init' ||
      (uri.computed ? lit(uri.key) : (uri.key.name ?? lit(uri.key))) !== 'uri'
    )
      imageSource({});
    const value = lit(uri.value);
    if (value !== undefined) imageSource({ uri: value });
  } else {
    imageSource(lit(node));
  }
}

const safeAreaEdgesDiagnostic = `[safe-area-edges] ${safeAreaEdgesGuide}`;

export function checkSafeAreaEdgesSyntax(node: any, isEdge = false): void {
  if (!node) {
    if (isEdge) throw new Error(safeAreaEdgesDiagnostic);
    return;
  }
  if (node.type === 'ArrayExpression' && !isEdge) {
    for (const item of node.elements) {
      if (item?.type === 'SpreadElement') checkSafeAreaEdgesSyntax(item.argument);
      else checkSafeAreaEdgesSyntax(item, true);
    }
    return;
  }
  if (node.type === 'ConditionalExpression') {
    checkSafeAreaEdgesSyntax(node.consequent, isEdge);
    checkSafeAreaEdgesSyntax(node.alternate, isEdge);
    return;
  }
  const value = lit(node);
  if (
    value !== undefined
      ? !isEdge || !isSafeAreaEdge(value)
      : ['ObjectExpression', 'ArrayExpression', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)
  ) {
    throw new Error(safeAreaEdgesDiagnostic);
  }
}

const OCTANE_STYLE_PRIMITIVES = new Set([
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'ScrollView',
  'TextInput',
  'Switch',
  'Slider',
  'ActivityIndicator',
  'Modal',
  'Overlay',
  'List',
  'SectionList',
  'ImageBackground',
  'Chart',
  'CustomView',
  'WebView',
  'KeyboardAvoidingView',
  'KeyboardStickyView',
  'KeyboardAwareScrollView',
  'KeyboardToolbar',
  'ForwardedView',
  'NativeBox',
]);

const STYLE_PROP_NAMES = new Set(['style', 'contentContainerStyle', 'imageStyle']);

export function octanePrimitiveIssues(
  program: any,
  dead: Set<any>,
  bakeTarget: string,
  addStyle: (slot: any, tag: string) => void,
  addInlineStyle?: (slot: any, tag: string) => void,
  /** The style of any other component. */
  addComponentStyle?: (slot: any) => void,
): any[] {
  const components = new Map<string, string>();
  const styleOnlyComponents = new Map<string, string>();
  // The web build checks each module alone: there a primitive is an import, not its definition.
  const imported = new Map<string, string>();
  const namespaces = new Set<string>();
  const locals = new Set<any>();
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration' || node.source.value !== '@bake-native/octane') continue;
    for (const { type, imported: from, local } of node.specifiers) {
      if (type === 'ImportNamespaceSpecifier') namespaces.add(local.name);
      else if (from) imported.set(local.name, from.name ?? from.value);
      else continue;
      locals.add(local);
    }
  }
  // Treat only these imports as free so parameters and local bindings still shadow them.
  const references = new Set(locals.size ? freeReferences(program, locals).map((ref) => ref.node) : []);
  function importedPrimitive(component: any) {
    if (component.type === 'Identifier' && references.has(component)) return imported.get(component.name);
    if (
      component.type === 'MemberExpression' &&
      namespaces.has(component.object.name) &&
      references.has(component.object)
    )
      return staticPropName(component.property, component.computed);
  }
  walkAst(program, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init?.type === 'Identifier') {
      const tag = components.get(node.init.name);
      if (tag) components.set(node.id.name, tag);
      const styleTag = styleOnlyComponents.get(node.init.name);
      if (styleTag) styleOnlyComponents.set(node.id.name, styleTag);
      return;
    }
    if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || node.init?.type !== 'CallExpression')
      return;
    const [target, component] = node.init.arguments;
    if (lit(target) !== 'native' || component?.type !== 'FunctionExpression') return;
    const rawName = component.id?.name ?? '';
    const baseName = rawName.replace(/\$\d+$/, '');
    const name = baseName.replace(/(?:Native|Impl)$/, '');
    if (name === 'BakeNativeContainer') components.set(node.id.name, 'View');
    else if (name === 'BakeNativeSafeAreaView') components.set(node.id.name, 'SafeAreaView');
    else if (name === 'BakeNativeText') components.set(node.id.name, 'Text');
    else if (name === 'BakeNativeImage') components.set(node.id.name, 'Image');
    else if (OCTANE_STYLE_PRIMITIVES.has(baseName)) styleOnlyComponents.set(node.id.name, baseName);
    else if (OCTANE_STYLE_PRIMITIVES.has(name)) styleOnlyComponents.set(node.id.name, name);
  });
  const out: any[] = [];
  // Whether the prop is a handler for an event no native host sends. One that this target leaves out is no error.
  const reportUnsentEvent = (tag: string, name: unknown, value: any, start: number): boolean => {
    const found = typeof name === 'string' ? unsentEventIssue(name, bakeTarget) : undefined;
    if (found && !isNullishNode(value)) out.push({ ...found, start, tag, nth: 0 });
    return Boolean(found);
  };
  // Whether the component refuses the prop, or this written value of `hidden`.
  const reportUnused = (tag: string, name: unknown, value: any, start: number): boolean => {
    const found = unusedPropIssue(tag, String(name));
    if (found) out.push({ ...found, start, tag, nth: 0 });
    if (found || name !== 'hidden') return Boolean(found);
    const message = hiddenValueError(lit(value));
    if (message) out.push({ id: 'hidden-value', subject: 'hidden', message, start, tag, nth: 0 });
    return Boolean(message);
  };
  walkLive(
    program,
    (node) => {
      if (node.type !== 'CallExpression' || node.arguments.length !== 3) return;
      const [target, component, props] = node.arguments;
      if (lit(target) !== 'native' || !isPropsCall(props)) return;
      const importedTag = importedPrimitive(component);
      if (importedTag) {
        for (const entry of props.arguments[0].elements) {
          const [op, key, value] = entry.elements;
          if (lit(op) !== 'spread') reportUnused(importedTag, lit(key), value, entry.start);
        }
        return;
      }
      const styleOnlyTag = styleOnlyComponents.get(component.name);
      if (styleOnlyTag) {
        for (const entry of props.arguments[0].elements) {
          const [op, key, value] = entry.elements;
          if (lit(op) === 'spread') continue;
          const name = lit(key);
          if (reportUnsentEvent(styleOnlyTag, name, value, entry.start)) continue;
          reportUnused(styleOnlyTag, name, value, entry.start);
          if (typeof name === 'string' && STYLE_PROP_NAMES.has(name)) {
            addStyle(value, styleOnlyTag);
            addInlineStyle?.(value, styleOnlyTag);
          }
        }
        return;
      }
      const tag = components.get(component.name);
      if (!tag) {
        for (const entry of props.arguments[0].elements) {
          const [op, key, value] = entry.elements;
          if (lit(op) !== 'spread' && lit(key) === 'style') addComponentStyle?.(value);
        }
        return;
      }
      const allowed =
        tag === 'Image'
          ? OCTANE_IMAGE_PROPS
          : tag === 'SafeAreaView'
            ? OCTANE_SAFE_AREA_VIEW_PROPS
            : tag === 'View'
              ? OCTANE_VIEW_PROPS
              : OCTANE_TEXT_PROPS;
      for (const entry of props.arguments[0].elements) {
        const [op, key, value] = entry.elements;
        const name = lit(key);
        if (lit(op) !== 'spread' && reportUnsentEvent(tag, name, value, entry.start)) continue;
        if (name === 'hidden' && reportUnused(tag, name, value, entry.start)) continue;
        if (lit(op) === 'spread') {
          out.push({
            ...issue(
              'markup-spread',
              'spread',
              `a spread of props onto <${tag}>`,
              null,
              'its keys are not known at build time',
              'pass the props one by one',
            ),
            start: entry.start,
            tag,
            nth: 0,
          });
        } else if (typeof name === 'string' && !allowed.has(name) && !name.startsWith('data-')) {
          out.push({
            ...issue(
              `${tag.toLowerCase()}-prop-unknown`,
              name,
              `the prop \`${name}\` on <${tag}>`,
              null,
              `Octane ${tag} does not use it`,
              name === 'ref'
                ? `wrap the <${tag}> in a <View> and put the ref on that View`
                : `use ${[...allowed].join(', ')}`,
            ),
            start: entry.start,
            tag,
            nth: 0,
          });
        } else if (tag === 'SafeAreaView' && name === 'edges') {
          try {
            checkSafeAreaEdgesSyntax(value);
          } catch (e: any) {
            out.push({ id: 'safe-area-edges', subject: name, message: e.message, start: entry.start, tag, nth: 0 });
          }
        } else if (name === 'style') {
          addStyle(value, tag);
          addInlineStyle?.(value, tag);
        } else if (tag === 'Image') {
          try {
            const v = lit(value);
            if (name === 'resizeMode' && v != null) imageFit(v);
            if (name === 'source') checkImageSourceSyntax(value);
            if (name === 'alt' && v != null && typeof v !== 'string') throw new Error('Pass text to alt.');
          } catch (e: any) {
            out.push({ id: 'image-prop-value', subject: name, message: e.message, start: entry.start, tag, nth: 0 });
          }
        }
      }
    },
    dead,
  );
  return out;
}
