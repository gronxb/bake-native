// React's JSX transform keeps source maps through tree shaking. Validate authored JSX at the
// live source positions, so an unsupported host hidden behind a later update is checked, while
// a host compiled out for this target is not. Both adapters use the same native support table.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MagicString from 'magic-string';
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import {
  checkElement,
  checkImageSourceSyntax,
  checkSafeAreaEdgesSyntax,
  decodeMappings,
  elementRefIssues,
  lineStartsOf,
  parseSync,
  patternNames,
  REACT_DOM_UNSUPPORTED_SUBPATHS,
  reactDomImportIssues,
  reactDomSubpathIssue,
  styleCss,
  SUPPORT,
  UI_COMPONENTS,
  UI_SWIFT_STYLE_KEYS,
  VIEW_ELEMENTS,
} from 'bake-native/compiler';
import * as contract from '../src/primitives.contract.js';
import { reactViewWrapper } from './native-view-codegen.ts';
export { reactViewFiles, reactViewFiles as viewFiles } from './native-view-codegen.ts';
export { hostCalls } from './host-calls.ts';
import { checkReactList } from './react-list-check.ts';
export * from '../src/primitives.contract.js';

export const firstFramePolicy = {
  requireVisibleContent: true,
  emptyFrameGuide:
    'Render visible text outside SVG, a painted foreground, or a filled or stroked SVG shape on the initial screen or in a synchronous Suspense fallback. Bundled and remote images decode asynchronously.',
};

const adapter = fileURLToPath(new URL('../src', import.meta.url)).replaceAll('\\', '/');
const checkedHost = `${adapter}/checked-host.js`;
// Packages that drive the browser's DOM, and the module that stands in for each on native targets
// (docs/design/react-shadcn-native.md). `major` is the published version the stand-in follows.
const NATIVE_MODULES = {
  'react-dom': { file: 'dom.js' },
  '@radix-ui/primitive': { file: 'radix/primitive.js', major: 1 },
  '@radix-ui/react-portal': { file: 'radix/portal.js', major: 1 },
  '@radix-ui/react-presence': { file: 'radix/presence.js', major: 1 },
  '@radix-ui/react-focus-scope': { file: 'radix/focus-scope.js', major: 1 },
  '@radix-ui/react-focus-guards': { file: 'radix/focus-guards.js', major: 1 },
  '@radix-ui/react-dismissable-layer': { file: 'radix/dismissable-layer.js', major: 1 },
  '@radix-ui/react-use-layout-effect': { file: 'radix/use-layout-effect.js', major: 1 },
  '@radix-ui/react-label': { file: 'radix/label.js', major: 2 },
  '@radix-ui/react-collection': { file: 'radix/collection.js', major: 1 },
  '@radix-ui/react-roving-focus': { file: 'radix/roving-focus.js', major: 1 },
  '@radix-ui/react-popper': { file: 'radix/popper.js', major: 1 },
  '@radix-ui/react-tooltip': { file: 'radix/tooltip.js', major: 1 },
  '@radix-ui/react-hover-card': { file: 'radix/hover-card.js', major: 1 },
  '@radix-ui/react-avatar': { file: 'radix/avatar.js', major: 1 },
  '@radix-ui/react-checkbox': { file: 'radix/checkbox.js', major: 1 },
  '@radix-ui/react-switch': { file: 'radix/switch.js', major: 1 },
  '@radix-ui/react-radio-group': { file: 'radix/radio-group.js', major: 1 },
  '@radix-ui/react-tabs': { file: 'radix/tabs.js', major: 1 },
  '@radix-ui/react-menu': { file: 'radix/menu.js', major: 2 },
  '@radix-ui/react-dropdown-menu': { file: 'radix/dropdown-menu.js', major: 2 },
  '@radix-ui/react-context-menu': { file: 'radix/context-menu.js', major: 2 },
  '@radix-ui/react-menubar': { file: 'radix/menubar.js', major: 1 },
  '@radix-ui/react-select': { file: 'radix/select.js', major: 2 },
  '@radix-ui/react-navigation-menu': { file: 'radix/navigation-menu.js', major: 1 },
  '@radix-ui/react-collapsible': { file: 'radix/collapsible.js', major: 1 },
  '@radix-ui/react-accordion': { file: 'radix/accordion.js', major: 1 },
  '@radix-ui/react-slider': { file: 'radix/slider.js', major: 1 },
  '@radix-ui/react-scroll-area': { file: 'radix/scroll-area.js', major: 1 },
  'react-remove-scroll': { file: 'radix/remove-scroll.js', major: 2 },
  'aria-hidden': { file: 'radix/aria-hidden.js', major: 1 },
  vaul: {
    file: 'compat/vaul.js',
    major: 1,
    members: {
      Drawer: [
        'Root',
        'NestedRoot',
        'Trigger',
        'Portal',
        'Close',
        'Overlay',
        'Content',
        'Title',
        'Description',
        'Handle',
      ],
    },
  },
  'react-resizable-panels': { file: 'compat/react-resizable-panels.js', major: 4 },
  'input-otp': { file: 'compat/input-otp.js', major: 1 },
  cmdk: {
    file: 'compat/cmdk.js',
    major: 1,
    members: {
      Command: ['Input', 'List', 'Empty', 'Group', 'Item', 'Separator', 'Loading', 'Dialog'],
    },
  },
  'embla-carousel-react': { file: 'compat/embla-carousel-react.js', major: 8 },
  'react-day-picker': { file: 'compat/react-day-picker.js', major: 10 },
  'next-themes': { file: 'compat/next-themes.js', major: 0 },
  sonner: { file: 'compat/sonner.js', major: 2 },
};
// Framework modules the checks skip. The stand-ins are checked like the packages they replace.
const ownModule = (path) =>
  path.startsWith(adapter + '/') && !path.startsWith(adapter + '/radix/') && !path.startsWith(adapter + '/compat/');

/** The version of package `name` that owns `file`. */
function packageVersion(file, name) {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (!existsSync(manifest)) continue;
    const json = JSON.parse(readFileSync(manifest, 'utf8'));
    if (json.name === name) return json.version;
  }
}

const REACT_TRANSFORM_CACHE_MAX = 1024;
const reactTransformCache = new Map<string, { code: string; map: any } | null>();

function cachedReactTransform(key: string, compute: () => { code: string; map: any } | null) {
  if (reactTransformCache.has(key)) {
    const hit = reactTransformCache.get(key)!;
    reactTransformCache.delete(key);
    reactTransformCache.set(key, hit);
    return hit ? { code: hit.code, map: hit.map ? { ...hit.map } : hit.map } : hit;
  }
  const value = compute();
  reactTransformCache.set(key, value);
  if (reactTransformCache.size > REACT_TRANSFORM_CACHE_MAX) {
    const oldest = reactTransformCache.keys().next().value;
    if (oldest !== undefined) reactTransformCache.delete(oldest);
  }
  return value ? { code: value.code, map: value.map ? { ...value.map } : value.map } : value;
}

// The synchronous bake has no elapsed scheduling time. Scope a clock to Scheduler itself so
// component reads of Date.now()/performance.now() still trip the first-screen probes.
export const schedulerClock = {
  name: 'bake-react-scheduler-clock',
  enforce: 'pre',
  transform: {
    order: 'pre' as const,
    filter: { id: /[\\/]scheduler[\\/]cjs[\\/]scheduler\.(?:production|development)\.js$/ },
    handler(code, id) {
      if (/\/scheduler\/cjs\/scheduler\.(production|development)\.js$/.test(id.replaceAll('\\', '/'))) {
        return {
          code:
            'const performance = globalThis.__bakeBaking || globalThis.__bakeBakePreview ? { now: () => 0 } : globalThis.performance;\n' +
            code,
          map: null,
        };
      }
    },
  },
};

const nameOf = (node) => node?.name ?? node?.value;
const unwrap = (node) => (node?.type === 'JSXExpressionContainer' ? node.expression : node);
const propName = (node) => (node.computed && node.key.type !== 'Literal' ? undefined : nameOf(node.key));

function walk(node, visit) {
  if (!node?.type) return;
  visit(node);
  for (const child of Object.values<any>(node)) {
    if (Array.isArray(child)) for (const n of child) walk(n, visit);
    else if (child?.type) walk(child, visit);
  }
}

function loc(file, source, offset) {
  const prefix = source.slice(0, offset);
  return { file, line: prefix.split('\n').length, column: offset - prefix.lastIndexOf('\n') };
}

// Imports and constants resolve where the expression is declared. A prop, destructured
// parameter or local mutable binding shadows an outer constant even before its first use.
function bindings(program: any, radixNamespaces?: any) {
  const frames = new WeakMap();
  const frame = (parent) => ({ parent, names: new Map(), resolved: null });
  const root = frame(null);
  function scan(node, local, fn) {
    if (!node?.type) return;
    const functionNode = ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node.type);
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
      if (node.id) local.names.set(node.id.name, { value: node });
    }
    if (functionNode) {
      local = fn = frame(local);
      if (node.id) local.names.set(node.id.name, { value: node });
      for (const param of node.params) for (const name of patternNames(param)) local.names.set(name, { param: true });
    } else if (
      ['BlockStatement', 'CatchClause', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'SwitchStatement'].includes(
        node.type,
      )
    ) {
      local = frame(local);
      if (node.param) for (const name of patternNames(node.param)) local.names.set(name, null);
    }
    frames.set(node, local);
    if (node.type === 'ImportDeclaration') {
      for (const spec of node.specifiers)
        local.names.set(spec.local.name, {
          imported: {
            module: node.source.value,
            name: nameOf(spec.imported) ?? '*',
            defaultImport: spec.type === 'ImportDefaultSpecifier',
          },
        });
    }
    if (node.type === 'VariableDeclaration') {
      const defined = node.kind === 'var' ? fn : local;
      for (const d of node.declarations)
        for (const name of patternNames(d.id)) {
          defined.names.set(name, node.kind === 'const' && d.id.type === 'Identifier' ? { value: d.init } : null);
        }
    }
    for (const child of Object.values<any>(node)) {
      if (Array.isArray(child)) for (const n of child) scan(n, local, fn);
      else if (child?.type) scan(child, local, fn);
    }
  }
  scan(program, root, root);
  function resolveFrame(f) {
    if (f.resolved) return f.resolved;
    const parent = f.parent && resolveFrame(f.parent);
    const values = new Map(parent?.values),
      imports = new Map(parent?.imports),
      params = new Set(parent?.params);
    for (const [name, decl] of f.names) {
      if (decl?.value) values.set(name, decl.value);
      else values.delete(name);
      if (decl?.imported) imports.set(name, decl.imported);
      else imports.delete(name);
      if (decl?.param) params.add(name);
      else params.delete(name);
    }
    f.resolved = { values, imports, params, radixNamespaces, at: (node) => resolveFrame(frames.get(node) ?? f) };
    return f.resolved;
  }
  return resolveFrame(root);
}

export function reactRootParams(file, rel = 'src/App.tsx') {
  const source = readFileSync(file, 'utf8'),
    { program } = parseSync(file, source);
  const scope = bindings(program);
  const { values } = scope;
  let named, fallback;
  for (const node of program.body) {
    if (node.type === 'ExportDefaultDeclaration') fallback = node.declaration;
    if (node.type !== 'ExportNamedDeclaration') continue;
    const decl = node.declaration;
    if (decl?.id?.name === 'App') named = decl;
    else if (decl?.declarations?.some((v) => v.id.name === 'App')) named = values.get('App');
    for (const spec of node.specifiers) {
      if (nameOf(spec.exported) === 'App') named = values.get(spec.local.name);
      if (nameOf(spec.exported) === 'default') fallback = values.get(spec.local.name);
    }
  }
  let root = named ?? fallback;
  // React.memo and forwardRef preserve the screen's first prop parameter.
  const seen = new Set();
  while (root && !seen.has(root)) {
    seen.add(root);
    if (root.type === 'Identifier') {
      root = values.get(root.name);
      continue;
    }
    if (root.type !== 'CallExpression') break;
    const api = reference(root.callee, scope);
    if (api?.module !== 'react' || !['memo', 'forwardRef'].includes(api.name)) break;
    root = root.arguments[0];
  }
  const p = root?.params?.[0];
  const pattern = p?.type === 'AssignmentPattern' ? p.left : p;
  const keys = (pattern?.properties ?? [])
    .filter((prop) => prop.type === 'Property')
    .map((prop) => ({
      name: propName(prop),
      hasDefault: prop.value.type === 'AssignmentPattern',
      start: prop.start,
    }));
  const at = (offset) => loc(rel, source, offset);
  return { params: { keys }, at, location: at(root?.start ?? 0) };
}

const isReactModule = (mod?: string) => mod === '@bake-native/react';

function reference(node, scope, seen = new Set()) {
  if (!node || seen.has(node)) return;
  seen.add(node);
  const here = scope.at(node);
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier') {
    return here.imports.get(node.name) ?? reference(here.values.get(node.name), here, seen);
  }
  if (
    node.type === 'CallExpression' &&
    node.callee.name === 'require' &&
    typeof node.arguments[0]?.value === 'string'
  ) {
    return { module: node.arguments[0].value, name: '*' };
  }
  if (node.type === 'SequenceExpression') return reference(node.expressions.at(-1), here, seen);
  if (node.type === 'MemberExpression' || node.type === 'JSXMemberExpression') {
    const owner = reference(node.object, here, seen);
    const key = nameOf(node.property);
    if (owner?.module === 'radix-ui' && owner.name !== '*') {
      const namespace = here.radixNamespaces?.get(owner.name);
      if ((!node.computed || node.property.type === 'Literal') && namespace?.exports.includes(key)) {
        return { module: namespace.module, name: key };
      }
      return;
    }
    const compoundMembers = owner && NATIVE_MODULES[owner.module]?.members?.[owner.name];
    if (compoundMembers && (!node.computed || node.property.type === 'Literal') && compoundMembers.includes(key)) {
      return { module: owner.module, name: `${owner.name}.${key}` };
    }
    if (owner?.name === '*') return { module: owner.module, name: key === 'default' ? '*' : key };
    if (
      owner?.module === '@bake-native/react/ui' &&
      owner.name === 'Picker' &&
      (!node.computed || node.property.type === 'Literal') &&
      key === 'Item'
    )
      return { module: owner.module, name: 'Picker.Item' };
    if (
      owner?.module === '@bake-native/react/ui/swift-ui' &&
      owner.name === 'ContextMenu' &&
      (!node.computed || node.property.type === 'Literal') &&
      (key === 'Trigger' || key === 'Items' || key === 'Preview')
    )
      return { module: owner.module, name: `ContextMenu${key}` };
    if (isReactModule(owner?.module) && owner.name === 'StyleSheet')
      return { module: owner.module, name: `StyleSheet.${key}` };
  }
}

// Follow static style objects, their conditional/array composition and StyleSheet.create keys.
// Dynamic leaf values are legal: native hosts can update a value of a known supported property.
function alternatives(node, scope, seen = new Set(), expandArrays = true) {
  const { values } = scope.at(node);
  if (!node || seen.has(node)) return [null];
  const next = new Set(seen).add(node);
  const choices = (child) => alternatives(child, scope, next, expandArrays);
  if (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'].includes(node.type))
    return choices(node.expression);
  if (node.type === 'Identifier' && values.has(node.name)) return choices(values.get(node.name));
  if (node.type === 'ConditionalExpression') return [...choices(node.consequent), ...choices(node.alternate)];
  if (node.type === 'LogicalExpression')
    return node.operator === '&&' ? choices(node.right) : [...choices(node.left), ...choices(node.right)];
  if (expandArrays && node.type === 'ArrayExpression') return node.elements.flatMap(choices);
  if (node.type === 'CallExpression') {
    const api = reference(node.callee, scope);
    if (isReactModule(api?.module) && ['StyleSheet.flatten', 'StyleSheet.compose'].includes(api.name)) {
      return node.arguments.flatMap(choices);
    }
  }
  if (node.type === 'MemberExpression') {
    const ref = reference(node, scope);
    if (
      isReactModule(ref?.module) &&
      (ref.name === 'StyleSheet.absoluteFill' || ref.name === 'StyleSheet.absoluteFillObject')
    ) {
      return [node];
    }
    const objects = choices(node.object);
    return objects.flatMap((obj) => {
      const api = obj?.type === 'CallExpression' ? reference(obj.callee, scope) : null;
      const object = isReactModule(api?.module) && api.name === 'StyleSheet.create' ? obj.arguments[0] : obj;
      const key = node.computed ? node.property.value : node.property.name;
      const field = object?.properties?.find((p) => p.type === 'Property' && propName(p) === key);
      return field ? choices(field.value) : [node];
    });
  }
  return [node];
}

function literal(node) {
  if (node?.type === 'Literal') return node.value;
  if (node?.type === 'UnaryExpression' && node.operator === '-' && typeof literal(node.argument) === 'number')
    return -literal(node.argument);
  if (node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression') return () => {};
  if (node?.type === 'ObjectExpression') {
    const result = {};
    for (const p of node.properties) {
      if (p.type !== 'Property' || propName(p) === undefined || literal(p.value) === undefined) return;
      result[propName(p)] = literal(p.value);
    }
    return result;
  }
}

const viewBoxProps = new Set([
  'ref',
  'className',
  'style',
  'id',
  'hidden',
  'role',
  'aria-label',
  'testID',
  'data-testid',
]);

function checkSource(
  source: any,
  file: any,
  target: any,
  live: any,
  result: any,
  adapterUI: any,
  importedView?: any,
  instrument?: any,
  radixNamespaces?: any,
) {
  const { program } = parseSync(file, source);
  if (adapterUI) {
    walk(program, (n) => {
      if (n.type !== 'Property' || !live(n.key.start, n.key.end)) return;
      const event = SUPPORT.events.supported[propName(n)]?.event;
      if (event) result.events.add(event);
    });
    return;
  }
  const index = bindings(program, radixNamespaces);
  let scope = index;
  const report = (node: any, id: any, message: any, subject?: any) =>
    result.errors.push({ ...loc(file, source, node.start), id, subject, message });
  const native = target !== 'web',
    apple = target === 'ios' || target === 'mac';
  const hostRefs: any[] = [];
  function checkStyle(node, component, at) {
    for (const val of alternatives(node, scope)) {
      if (val?.type === 'Literal' && !val.value) continue;
      if (val?.type === 'Identifier' && val.name === 'undefined') continue;
      if (
        component !== null &&
        ((val?.type === 'Identifier' && scope.at(val).params.has(val.name)) ||
          (val?.type === 'MemberExpression' &&
            !val.computed &&
            val.object?.type === 'Identifier' &&
            scope.at(val).params.has(val.object.name) &&
            nameOf(val.property) === 'style'))
      )
        continue;
      if (val?.type === 'MemberExpression') {
        const ref = reference(val, scope);
        if (
          isReactModule(ref?.module) &&
          (ref.name === 'StyleSheet.absoluteFill' || ref.name === 'StyleSheet.absoluteFillObject')
        )
          continue;
      }
      if (
        component === 'Pressable' &&
        (val?.type === 'ArrowFunctionExpression' || val?.type === 'FunctionExpression')
      ) {
        if (val.body && val.body.type !== 'BlockStatement') checkStyle(val.body, component, at);
        continue;
      }
      if (val?.type !== 'ObjectExpression') {
        report(
          at,
          'react-style',
          'Use an inline style object with explicit keys or a local StyleSheet.create entry so the build can check each native property.',
        );
        continue;
      }
      for (const p of val.properties) {
        if (p.type === 'SpreadElement') {
          checkStyle(p.argument, component, p);
          continue;
        }
        if (p.type !== 'Property' || typeof propName(p) !== 'string') {
          report(p, 'react-style', 'Write explicit style properties so the build can check every native style.');
          continue;
        }
        if (component !== null) {
          for (const branch of alternatives(p.value, scope)) {
            try {
              contract.validateStyleProperty(propName(p), literal(branch), component);
            } catch (e) {
              report(p, 'react-style', e.message, propName(p));
            }
          }
        }
      }
      if (component === null) {
        const css = styleCss(val);
        if (css) result.styles.push({ ...loc(file, source, val.start), css });
      }
    }
  }

  function host(tagNode, attributes, use = tagNode) {
    const binding = reference(tagNode, scope);
    const publicName = binding?.name ?? nameOf(tagNode);
    const name =
      binding?.module === '@bake-native/react/ui' && publicName === 'PickerItem' ? 'Picker.Item' : publicName;
    const isReactPkg = isReactModule(binding?.module);
    if (isReactPkg && name === 'List') {
      checkReactList(tagNode, attributes, scope, literal, report);
      result.events.add('layout');
      return;
    }
    const primitive = isReactPkg && Object.hasOwn(contract.primitiveProps, name);
    const view = binding && importedView?.(binding.module, binding.defaultImport ? 'default' : binding.name);
    const universal = binding?.module === '@bake-native/react/ui';
    const swift = binding?.module === '@bake-native/react/ui/swift-ui';
    const intrinsic =
      !binding && (tagNode.type === 'Literal' || (tagNode.type === 'JSXIdentifier' && /^[a-z]/.test(name)));
    if (!(view || primitive || universal || swift || (intrinsic && native))) return;
    if (view) {
      result.views.add(view.tag);
      result.viewLocations.set(view.name, loc(file, source, use.start));
    }
    if (native && intrinsic && attributes.some((a) => a.name === 'data-bake-view' || a.name === 'data-bake-props')) {
      report(
        tagNode,
        'view-marker',
        `<${name}> uses reserved native view attributes. Declare the view in native/views, run bake native view gen, and render its generated component.`,
        name,
      );
      return;
    }
    if (swift && !apple) {
      report(
        tagNode,
        'ui-swift-ui-target',
        `SwiftUI ${name} only renders on ios and mac. Use @bake-native/react/ui here or guard it with import.meta.env.BAKE_TARGET.`,
        name,
      );
      return;
    }
    const props = [],
      handlers = [];
    for (const attr of attributes) {
      if (!attr.name) {
        if (
          native &&
          intrinsic &&
          attr.value &&
          (use === tagNode || ['JSXIdentifier', 'Identifier'].includes(use.type))
        ) {
          const expression =
            use === tagNode || tagNode.type === 'JSXIdentifier'
              ? JSON.stringify(name)
              : source.slice(use.start, use.end);
          instrument?.('spread', attr.value, expression);
        } else
          report(attr.node, 'markup-spread', `Pass props to <${name}> explicitly so the build can check their names.`);
        continue;
      }
      const { name: key, value, node: at } = attr;
      if (key === 'key') continue;
      if (swift && key === 'modifiers') {
        for (const part of alternatives(value, scope)) {
          if (part?.type === 'Literal' && !part.value) continue;
          const kind = part?.type === 'CallExpression' ? reference(part.callee, scope) : null;
          const field =
            part?.type === 'ObjectExpression' &&
            part.properties.find((p) => p.type === 'Property' && propName(p) === '$type');
          const tag =
            kind?.module === '@bake-native/react/ui/swift-ui' ? kind.name : field ? literal(field.value) : undefined;
          if (!contract.SWIFT_UI_MODIFIERS.includes(tag))
            report(
              at,
              'ui-modifier',
              'Use exported SwiftUI modifier helpers such as padding() or frame() so the build can check the native modifier.',
            );
        }
      }
      const v = literal(value);
      if (view) {
        const prop = view.spec.props.find((p) => p.name === key),
          event = view.spec.events.find((e) => e.name === key);
        if (!prop && !event && !viewBoxProps.has(key)) {
          report(
            at,
            'view-prop',
            `<${view.name}> does not declare ${key}. Use a prop or event from ${view.file}, or add it to the spec and run bake native view gen.`,
            key,
          );
        }
        if (prop || event)
          for (const choice of alternatives(value, scope)) {
            const known = literal(choice);
            if (known == null) continue;
            const kind = prop?.type.kind ?? 'function';
            if (kind === 'enum' ? !prop.type.cases.includes(known) : typeof known !== kind) {
              const expected = kind === 'enum' ? prop.type.cases.map((c) => JSON.stringify(c)).join(' or ') : kind;
              report(at, 'view-value', `Pass ${expected} to ${view.name}.${key}, as declared in ${view.file}.`, key);
            }
          }
        if (native && key === 'style') checkStyle(value, null, at);
      } else if (primitive) {
        const imageSource = name === 'Image' && key === 'source';
        if (name === 'SafeAreaView' && key === 'edges') {
          for (const branch of alternatives(value, scope, new Set(), false)) {
            try {
              checkSafeAreaEdgesSyntax(branch);
            } catch (e) {
              report(at, 'safe-area-edges', e.message, key);
            }
          }
          continue;
        }
        for (const branch of alternatives(value, scope, new Set(), !imageSource)) {
          try {
            contract.validatePrimitiveProp(name, key, literal(branch));
            if (imageSource) checkImageSourceSyntax(branch);
            if (key === 'accessibilityState') {
              if (
                (branch?.type === 'Literal' && !branch.value) ||
                (branch?.type === 'Identifier' && branch.name === 'undefined')
              )
                continue;
              if (branch?.type !== 'ObjectExpression')
                throw new Error('Use an accessibilityState object with explicit supported state keys.');
              for (const state of branch.properties) {
                if (state.type !== 'Property' || typeof propName(state) !== 'string')
                  throw new Error('Write accessibilityState keys explicitly.');
                // A dynamic value can vary, but its state key must always be supported.
                for (const choice of alternatives(state.value, scope))
                  contract.validatePrimitiveProp(name, key, { [propName(state)]: literal(choice) ?? false });
              }
            }
          } catch (e) {
            report(at, 'react-prop', e.message, key);
          }
        }
        if (key === 'onPress') result.events.add('click');
        if (key === 'onLayout') result.events.add('parentlayout');
      } else if (universal || swift) {
        const spec = universal ? UI_COMPONENTS[name] : contract.SWIFT_UI_COMPONENTS[name];
        const supported = spec?.props ?? spec;
        if (!supported?.includes(key))
          report(
            at,
            'ui-prop',
            `<${name}> does not support ${key}. Use one of ${supported?.join(', ') ?? 'the documented components'}.`,
            key,
          );
        else if (spec?.values?.[key] && v !== undefined && !spec.values[key].includes(v))
          report(at, 'ui-value', `Use one of ${spec.values[key].join(', ')} for ${name}.${key}.`, key);
        if (universal && apple && name !== 'Host' && key === 'style') {
          for (const val of alternatives(value, scope))
            if (
              val?.type !== 'ObjectExpression' ||
              val.properties.some((p) => p.type !== 'Property' || !UI_SWIFT_STYLE_KEYS.includes(propName(p)))
            ) {
              report(at, 'ui-style', `Use a SwiftUI-supported style on ${name}: ${UI_SWIFT_STYLE_KEYS.join(', ')}.`);
            }
        }
      } else if (intrinsic && key !== 'children') {
        if (key === 'ref' && value?.type === 'Identifier') hostRefs.push(value);
        const prop = key === 'className' ? 'class' : key;
        props.push([prop, typeof v === 'string' ? v : null]);
        if (/^on[A-Z]/.test(key)) {
          handlers.push(key);
          const event = SUPPORT.events.supported[key]?.event;
          if (event) result.events.add(event);
        }
      }
      if (key === 'style' && (primitive || (intrinsic && native))) checkStyle(value, primitive ? name : null, at);
    }
    if (intrinsic) {
      if (VIEW_ELEMENTS.has(name)) result.views.add(name);
      for (const i of checkElement(name, props, handlers, target)) {
        const at = attributes.find((a) => a.name === i.subject)?.node ?? tagNode;
        report(at, i.id, i.message, i.subject);
      }
    }
  }

  // `call`: the element is created by a call (compiled JSX, createElement). An element type the
  // build cannot resolve there is checked when the element is created (checked-host.js).
  function checkTag(node: any, attrs: any, call?: any) {
    if (node.type === 'JSXIdentifier' && /^[a-z]/.test(node.name)) return host(node, attrs);
    const local = node.type === 'JSXIdentifier' ? { ...node, type: 'Identifier' } : node;
    for (const tag of alternatives(local, scope)) {
      if (!tag) continue;
      if (tag.type === 'Literal' && typeof tag.value !== 'string') {
        report(node, 'react-element', 'Use a supported host tag or a React component for the element type.');
        continue;
      }
      if (native && tag.type !== 'Literal' && !reference(tag, scope)) {
        if (
          [
            'FunctionExpression',
            'FunctionDeclaration',
            'ArrowFunctionExpression',
            'ClassExpression',
            'ClassDeclaration',
          ].includes(tag.type)
        )
          continue;
        const factory = tag.type === 'CallExpression' && reference(tag.callee, scope);
        if (isReactModule(factory?.module) && factory.name === 'defineCustomView') continue;
        if (factory?.module === 'react' && ['memo', 'forwardRef', 'lazy', 'createContext'].includes(factory.name))
          continue;
        if (['Provider', 'Consumer'].includes(nameOf(tag.property))) {
          const owner = scope.at(tag).values.get(tag.object?.name);
          if (owner?.type === 'CallExpression' && reference(owner.callee, scope)?.name === 'createContext') continue;
        }
        if (call && ['Identifier', 'MemberExpression'].includes(node.type)) instrument?.('element', call);
        else
          report(
            node,
            'react-element',
            'The native element type cannot be checked. Import a component or write explicit branches with supported host tags.',
          );
        continue;
      }
      host(tag, attrs, node);
    }
  }

  walk(program, (n) => {
    if (n.type !== 'JSXElement' && n.type !== 'CallExpression') return;
    scope = index.at(n);
    if (n.type === 'JSXElement' && live(n.openingElement.start, n.openingElement.end)) {
      const opening = n.openingElement;
      if (native && opening.name?.type === 'JSXIdentifier' && opening.name.name === 'table') {
        for (const child of n.children) {
          if (
            child.type === 'JSXElement' &&
            child.openingElement?.name?.type === 'JSXIdentifier' &&
            child.openingElement.name.name === 'tr'
          ) {
            report(
              child.openingElement,
              'element-table-tr-parent',
              '<tr> directly inside <table> is not supported on native targets: a row outside <thead>, <tbody> or <tfoot> inherits vertical-align: baseline and fails closed at render time. Instead: wrap <tr> rows inside <tbody>, <thead>, or <tfoot> (element-table-tr-parent).',
              'tr',
            );
          }
        }
      }
      const attrs = opening.attributes.flatMap((a) => {
        if (a.type !== 'JSXSpreadAttribute')
          return [
            { name: nameOf(a.name), node: a, value: a.value ? unwrap(a.value) : { type: 'Literal', value: true } },
          ];
        const fields = a.argument.type === 'ObjectExpression' ? a.argument.properties : null;
        return fields?.every((p) => p.type === 'Property' && typeof propName(p) === 'string')
          ? fields.map((p) => ({ name: propName(p), node: p, value: p.value }))
          : [{ node: a, value: a.argument }];
      });
      for (const child of n.children) {
        if (child.type === 'JSXText' && !child.value.trim()) continue;
        attrs.push({ name: 'children', node: child, value: unwrap(child) });
      }
      checkTag(opening.name, attrs);
    }
    if (n.type !== 'CallExpression' || !live(n.start, n.callee.end)) return;
    const binding = reference(n.callee, scope);
    if (isReactModule(binding?.module) && binding.name === 'StyleSheet.create') {
      for (const map of alternatives(n.arguments[0], scope)) {
        if (map?.type !== 'ObjectExpression') {
          report(n, 'react-style', 'Pass a static object of named styles to StyleSheet.create.');
          continue;
        }
        for (const p of map.properties) {
          if (p.type !== 'Property' || typeof propName(p) !== 'string') {
            report(p, 'react-style', 'Write each StyleSheet.create entry as a named style.');
            continue;
          }
          checkStyle(p.value, undefined, p);
        }
      }
      return;
    }
    const clone = binding?.module === 'react' && binding.name === 'cloneElement';
    const factory =
      (binding?.module === 'react' && binding.name === 'createElement') ||
      (['react/jsx-runtime', 'react/jsx-dev-runtime'].includes(binding?.module) &&
        ['jsx', 'jsxs', 'jsxDEV'].includes(binding?.name));
    if (!factory && !clone) return;
    const [tag, props] = n.arguments;
    if (!tag) return;
    const attrs =
      props?.type === 'ObjectExpression'
        ? props.properties.map((p) => ({
            name: p.type === 'Property' ? propName(p) : undefined,
            value: p.type === 'SpreadElement' ? p.argument : p.value,
            node: p,
          }))
        : props && literal(props) !== null
          ? [{ node: props, value: props }]
          : [];
    if (binding.module === 'react')
      for (const child of n.arguments.slice(2)) attrs.push({ name: 'children', node: child, value: child });
    if (clone) {
      if (!attrs.length) return;
      for (const original of alternatives(tag, scope)) {
        if (original?.type === 'JSXElement') checkTag(original.openingElement.name, attrs);
        else if (native) instrument?.('clone', n);
      }
    } else checkTag(tag, attrs, n);
  });
  if (native && hostRefs.length) {
    for (const i of elementRefIssues(program, new Set(), hostRefs)) {
      if (live(i.start, i.start + 1)) {
        result.errors.push({ ...loc(file, source, i.start), id: i.id, subject: i.subject, message: i.message });
      }
    }
  }
}

// The umbrella exports module namespaces, not components. Read its resolved ESM entry and ask
// the bundler for the scoped modules' exports before treating any member as an imported component.
async function radixNamespaceExports(context, importer, cache) {
  const entry = await context.resolve('radix-ui', importer);
  if (!entry || entry.external || !existsSync(entry.id)) return;
  if (!cache.has(entry.id)) {
    const { program } = parseSync(entry.id, readFileSync(entry.id, 'utf8'));
    const { imports } = bindings(program);
    const namespaces = new Map();
    for (const statement of program.body) {
      if (statement.type === 'ExportAllDeclaration' && statement.exported) {
        namespaces.set(nameOf(statement.exported), statement.source.value);
      }
      if (statement.type !== 'ExportNamedDeclaration' || statement.source) continue;
      for (const spec of statement.specifiers) {
        const binding = imports.get(nameOf(spec.local));
        if (binding?.name === '*' && !binding.defaultImport) namespaces.set(nameOf(spec.exported), binding.module);
      }
    }
    const exports = new Map();
    for (const [name, module] of namespaces) {
      if (!module.startsWith('@radix-ui/')) continue;
      const resolved = await context.resolve(module, entry.id);
      if (!resolved || resolved.external) continue;
      let members = context.getModuleInfo(resolved.id)?.exports;
      if ((!members || members.length === 0) && existsSync(resolved.id)) {
        const { program: modProg } = parseSync(resolved.id, readFileSync(resolved.id, 'utf8'));
        members = [];
        for (const st of modProg.body) {
          if (st.type === 'ExportNamedDeclaration') {
            if (st.declaration?.id?.name) members.push(st.declaration.id.name);
            if (st.declaration?.declarations) {
              for (const d of st.declaration.declarations) if (d.id?.name) members.push(d.id.name);
            }
            for (const sp of st.specifiers ?? []) members.push(nameOf(sp.exported));
          }
        }
      }
      if (members?.length) exports.set(name, { module, exports: members });
    }
    cache.set(entry.id, exports);
  }
  return cache.get(entry.id);
}

// Follow the bundler's imports, including barrels and aliases. A user component that happens
// to share a view's name keeps its own props. Only modules importing a generated view are read.
async function viewImports(context: any, wrappers: any) {
  const reachable = new Set<string>(wrappers.keys()),
    imports = new Map(),
    exported = new Map();
  for (const file of reachable) {
    for (const id of context.getModuleInfo(file)?.importers ?? []) reachable.add(id);
  }
  for (const file of reachable) {
    const view = wrappers.get(file);
    if (view) {
      exported.set(file, (name) => (name === view.name ? view : undefined));
      continue;
    }
    if (!/\.[cm]?[jt]sx?$/.test(file) || !existsSync(file)) continue;
    const { program } = parseSync(file, readFileSync(file, 'utf8'));
    const modules = new Map();
    for (const statement of program.body) {
      const specifier = statement.source?.value;
      if (!specifier || modules.has(specifier)) continue;
      const id = (await context.resolve(specifier, file))?.id;
      if (reachable.has(id)) modules.set(specifier, id);
    }
    const lookup = (specifier, name, seen) => exported.get(modules.get(specifier))?.(name, seen);
    imports.set(file, lookup);
    const scope = bindings(program);
    exported.set(file, (name, seen = new Set()) => {
      if (seen.has(file)) return;
      const next = new Set(seen).add(file);
      for (const statement of program.body) {
        if (statement.type === 'ExportAllDeclaration') {
          const view = lookup(statement.source.value, name, next);
          if (view) return view;
        }
        let from;
        if (statement.type === 'ExportDefaultDeclaration' && name === 'default')
          from = reference(statement.declaration, scope);
        if (statement.type === 'ExportNamedDeclaration') {
          const spec = statement.specifiers.find((s) => nameOf(s.exported) === name);
          if (spec && statement.source) return lookup(statement.source.value, nameOf(spec.local), next);
          const local = spec?.local ?? statement.declaration?.declarations?.find((d) => d.id.name === name)?.init;
          from = reference(local, scope);
        }
        if (from) return lookup(from.module, from.defaultImport ? 'default' : from.name, next);
      }
    });
  }
  return imports;
}

const reactCheckSourceCache = new Map<
  string,
  { errors: any[]; styles: any[]; views: string[]; events: string[]; viewLocations: [string, any][] }
>();

export function reactChecks(root, target, catalog = []) {
  root = realpathSync(root);
  const recognizeView = reactViewWrapper(root, catalog);
  const result = { errors: [], styles: [], views: new Set(), events: new Set(), viewLocations: new Map() };
  const wrappers = new Map();
  const standsInFor = new Map(),
    moduleErrors = [];
  const reactDomStubs = new Map<string, { baseDom: boolean; defaultMarker?: string; named: Map<string, string> }>();
  const reactDomFindings: { marker: string; finding: any }[] = [];
  const reactDomVidByKey = new Map<string, string>();
  let reactDomSeq = 0;
  const isReactInternal = (p: string) =>
    ownModule(p) || /\/node_modules\/(?:react|react-dom|react-reconciler|scheduler)\//.test(p);
  const plugin = {
    name: 'bake-react-capabilities',
    enforce: 'pre',
    async resolveId(id, importer, options) {
      if (!importer) return;
      if (target === 'web') return;
      const normImporter = importer.replaceAll('\\', '/');
      if (REACT_DOM_UNSUPPORTED_SUBPATHS.has(id) && !isReactInternal(normImporter)) {
        const cleanImporter = importer.split('?')[0];
        const rel = relative(root, cleanImporter).replaceAll('\\', '/');
        const key = `${rel}\0${id}`;
        let vid = reactDomVidByKey.get(key);
        if (!vid) {
          const seq = ++reactDomSeq;
          vid = `\0bake-react-dom-unsupported:${seq}:${id}`;
          reactDomVidByKey.set(key, vid);
          const marker = `__bakeReactDomStub_${seq}`;
          const source = existsSync(cleanImporter) ? readFileSync(cleanImporter, 'utf8') : '';
          const named = new Map<string, string>();
          const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          for (const m of source.matchAll(new RegExp(`import\\s+(?!type\\b)\\{([^}]*)\\}\\s*from\\s*['"]${esc}['"]`, 'g'))) {
            for (const part of m[1].split(',')) {
              const cleaned = part.trim();
              if (!cleaned || /^type\s+/.test(cleaned)) continue;
              const name = /^([A-Za-z_$][\w$]*)/.exec(cleaned)?.[1];
              if (name && name !== 'default') named.set(name, marker);
            }
          }
          reactDomStubs.set(vid, { baseDom: false, defaultMarker: marker, named });
          const issues = reactDomImportIssues(source, rel).filter((i) => i.subject === id);
          if (issues.length) {
            for (const issue of issues) {
              reactDomFindings.push({
                marker,
                finding: {
                  file: rel,
                  line: issue.line,
                  column: issue.column,
                  id: issue.id,
                  subject: issue.subject,
                  message: issue.message,
                },
              });
            }
          } else {
            const offset = Math.max(0, source.indexOf(id));
            reactDomFindings.push({
              marker,
              finding: { ...loc(rel, source, offset), ...reactDomSubpathIssue(id) },
            });
          }
        }
        return vid;
      }
      // A stand-in imports what the package it replaces depends on, from that package's install.
      const replaced = standsInFor.get(normImporter);
      const native = NATIVE_MODULES[id];
      if (!native)
        return replaced && /^[^./]/.test(id) ? this.resolve(id, replaced, { ...options, skipSelf: true }) : undefined;
      const file = `${adapter}/${native.file}`;
      if (native.major === undefined) {
        if (id === 'react-dom' && !isReactInternal(normImporter)) {
          const cleanImporter = importer.split('?')[0];
          const source = existsSync(cleanImporter) ? readFileSync(cleanImporter, 'utf8') : '';
          const rel = relative(root, cleanImporter).replaceAll('\\', '/');
          const bad = reactDomImportIssues(source, rel).filter((i) => i.subject.startsWith('react-dom:'));
          if (bad.length) {
            const key = `${rel}\0react-dom`;
            let vid = reactDomVidByKey.get(key);
            if (!vid) {
              const seq = ++reactDomSeq;
              vid = `\0bake-react-dom-unsupported:${seq}:react-dom`;
              reactDomVidByKey.set(key, vid);
              const named = new Map<string, string>();
              for (const i of bad) {
                const name = i.subject.slice('react-dom:'.length);
                const marker = `__bakeReactDomStub_${seq}_${name.replace(/[^A-Za-z0-9_$]/g, '_')}`;
                named.set(name, marker);
                reactDomFindings.push({
                  marker,
                  finding: {
                    file: rel,
                    line: i.line,
                    column: i.column,
                    id: i.id,
                    subject: i.subject,
                    message: i.message,
                  },
                });
              }
              reactDomStubs.set(vid, { baseDom: true, named });
            }
            return vid;
          }
        }
        return file;
      }
      const published = await this.resolve(id, replaced ?? importer, { ...options, skipSelf: true });
      if (!published) return;
      const version = packageVersion(published.id, id);
      if (Number(version?.split('.')[0]) !== native.major) {
        const source = existsSync(importer) ? readFileSync(importer, 'utf8') : '';
        const offset = Math.max(0, source.search(new RegExp(`["']${id.replace(/[/.]/g, '\\$&')}["']`)));
        moduleErrors.push({
          ...loc(relative(root, importer).replaceAll('\\', '/'), source, offset),
          id: 'react-native-module',
          subject: id,
          message: `${id} ${version} is not supported on native targets: @bake-native/react stands in for ${id} ${native.major}.x there, because the published module drives the browser's DOM. Instead: install ${id}@${native.major}, or render the component only where import.meta.env.BAKE_TARGET === 'web' (react-native-module).`,
        });
        // The published module stays in the bundle, so the build gets as far as reporting this.
        return published;
      }
      standsInFor.set(file, published.id);
      return file;
    },
    load(id) {
      if (!id.startsWith('\0bake-react-dom-unsupported:')) return;
      const stub = reactDomStubs.get(id);
      if (!stub) return;
      const lines: string[] = [];
      if (stub.baseDom) {
        lines.push(
          `export * from ${JSON.stringify(`${adapter}/dom.js`)};`,
          `export { default } from ${JSON.stringify(`${adapter}/dom.js`)};`,
        );
        for (const [name, marker] of stub.named) {
          lines.push(`export const ${name} = globalThis.${marker};`);
        }
      } else {
        lines.push(`const __s = globalThis.${stub.defaultMarker};`, 'export default __s;');
        for (const name of stub.named.keys()) {
          lines.push(`export const ${name} = __s;`);
        }
      }
      return {
        code: lines.join('\n') + '\n',
        map: null,
        moduleSideEffects: false,
      };
    },
    transform: {
      order: 'pre' as const,
      filter: {
        id: {
          include: /\.[cm]?[jt]sx?(?:\?|$)/,
          exclude: /[\\/]node_modules[\\/](?:react|react-dom|react-reconciler|scheduler)[\\/]/,
        },
      },
      handler(code, id) {
        const view = recognizeView(id, code);
        if (view) wrappers.set(id, view);
        const path = id.replaceAll('\\', '/');
        const isJsxFile = /\.[jt]sx$/.test(path);
        if (
          target === 'web' ||
          view ||
          !/\.[cm]?[jt]sx?$/.test(path) ||
          !(/cloneElement|createElement|jsx/.test(code) || (isJsxFile && code.includes('...')))
        )
          return;
        if (ownModule(path) || /\/node_modules\/(react|react-dom|react-reconciler|scheduler)\//.test(path)) return;
        const file = relative(root, id).replaceAll('\\', '/');
        const cacheKey = createHash('sha256').update(`${target}\0${file}\0${code}`).digest('hex');
        return cachedReactTransform(cacheKey, () => {
          const edits = new Map();
          checkSource(
            code,
            file,
            target,
            () => true,
            { errors: [], styles: [], views: new Set(), events: new Set(), viewLocations: new Map() },
            false,
            undefined,
            (method, node, tag) => edits.set(`${method}:${node.start}`, { method, node, tag }),
          );
          if (!edits.size) return null;
          let checker = '__bakeCheckedHost';
          while (code.includes(checker)) checker += '_';
          const output = new MagicString(code);
          output.prepend(`import * as ${checker} from ${JSON.stringify(checkedHost)};\n`);
          const text = (node) => code.slice(node.start, node.end);
          for (const { method, node, tag } of edits.values()) {
            const at = loc(file.replace(/^.*\/node_modules\//, ''), code, node.start);
            const check = `${checker}.${method === 'clone' ? 'clone' : 'host'}(${JSON.stringify(`${at.file}:${at.line}:${at.column}`)}, ${JSON.stringify(target)}, `;
            if (method === 'spread') {
              // {...props} -> {...host(at, target, tag, props)}
              output.appendLeft(node.start, `${check}${tag}, `).prependRight(node.end, ')');
            } else if (method === 'clone') {
              // cloneElement(element, props) -> clone(at, target, cloneElement, element, props)
              output.appendLeft(node.callee.start, check).overwrite(node.callee.end, node.arguments[0].start, ', ');
            } else {
              // jsx(Type, props) -> jsx(Type, host(at, target, Type, props))
              const [type, props] = node.arguments;
              if (props) output.appendLeft(props.start, `${check}${text(type)}, `).prependRight(props.end, ')');
              else output.appendRight(type.end, `, ${check}${text(type)})`);
            }
          }
          return { code: output.toString(), map: output.generateMap({ hires: true }) };
        });
      },
    },
    async generateBundle(options, bundle) {
      result.errors.length = result.styles.length = 0;
      result.errors.push(...moduleErrors);
      result.events.clear();
      result.views.clear();
      result.viewLocations.clear();
      const imports = await viewImports(this, wrappers);
      const radixCache = new Map();
      const nativeOnlyOnWeb = new Set<any>();
      const chunks = Object.values<any>(bundle).filter((chunk) => chunk.type === 'chunk');
      for (const entry of reactDomFindings) {
        if (chunks.some((chunk) => typeof chunk.code === 'string' && chunk.code.includes(entry.marker))) {
          result.errors.push(entry.finding);
        }
      }
      // A bundle of one chunk per module (bake dev) has chunks with no source: the bundler's own helpers.
      if (chunks.length && !chunks.some((chunk) => chunk.map))
        throw new Error('React native capability validation requires Vite source maps. Build with the Bake CLI.');
      for (const chunk of chunks) {
        const { map } = chunk;
        if (!map) continue;
        const bySource = new Map();
        for (const line of decodeMappings(map))
          for (const [, id, row, col] of line) {
            if (!bySource.has(id)) bySource.set(id, []);
            bySource.get(id).push([row, col]);
          }
        for (const [id, points] of bySource) {
          const source = map.sourcesContent?.[id],
            path = resolve(dirname(join(options.dir, chunk.fileName)), map.sources[id]);
          const isJsxFile = /\.[jt]sx$/.test(path);
          if (
            !source ||
            !/\.[cm]?[jt]sx?$/.test(path) ||
            !(/createElement|cloneElement|jsx(?:-dev)?-runtime|StyleSheet/.test(source) ||
              (isJsxFile && /<[A-Za-z_>$/]/.test(source)))
          )
            continue;
          const normalized = path.replaceAll('\\', '/');
          const adapterUI = normalized.startsWith(adapter + '/ui/');
          if (ownModule(normalized) && !adapterUI) continue;
          if (/\/node_modules\/(react|react-dom|react-reconciler|scheduler)\//.test(normalized)) continue;
          const lines = lineStartsOf(source);
          const offsets = [...new Set<number>(points.map(([row, col]: any) => lines[row] + col))].sort((a, b) => a - b);
          const live = (start, end) => {
            let lo = 0,
              hi = offsets.length;
            while (lo < hi) {
              const mid = (lo + hi) >>> 1;
              if (offsets[mid] < start) lo = mid + 1;
              else hi = mid;
            }
            return offsets[lo] < end;
          };
          const wrapper = wrappers.get(normalized);
          if (wrapper) {
            const { program } = parseSync(path, source);
            walk(program, (node) => {
              if (
                node.type === 'CallExpression' &&
                node.callee.name === 'createElement' &&
                node.arguments[0]?.value === wrapper.tag &&
                live(node.start, node.callee.end)
              ) {
                result.views.add(wrapper.tag);
                if (target === 'web' && wrapper.nativeOnly) nativeOnlyOnWeb.add(wrapper);
              }
            });
          } else {
            const radix =
              target !== 'web' && /['"]radix-ui['"]/.test(source)
                ? await radixNamespaceExports(this, path, radixCache)
                : undefined;
            const relFile = relative(root, path).replaceAll('\\', '/');
            const viewImportsMap = imports.get(normalized);
            const checkKey = createHash('sha256')
              .update(
                `${target}\0${adapterUI ? 1 : 0}\0${relFile}\0${source}\0${offsets.join(',')}\0${
                  viewImportsMap ? [...viewImportsMap.entries()].map(([k, v]) => `${k}:${v}`).join(',') : ''
                }\0${radix ? [...radix.entries()].map(([k, v]) => `${k}:${[...v].join(';')}`).join(',') : ''}`,
              )
              .digest('hex');
            let cached = reactCheckSourceCache.get(checkKey);
            if (!cached) {
              const local = {
                errors: [] as any[],
                styles: [] as any[],
                views: new Set<string>(),
                events: new Set<string>(),
                viewLocations: new Map<string, any>(),
              };
              checkSource(source, relFile, target, live, local, adapterUI, viewImportsMap, undefined, radix);
              cached = {
                errors: local.errors,
                styles: local.styles,
                views: [...local.views],
                events: [...local.events],
                viewLocations: [...local.viewLocations.entries()],
              };
              if (reactCheckSourceCache.size >= 4000) reactCheckSourceCache.clear();
              reactCheckSourceCache.set(checkKey, cached);
            }
            for (const e of cached.errors) result.errors.push(e);
            for (const s of cached.styles) result.styles.push(s);
            for (const v of cached.views) result.views.add(v);
            for (const ev of cached.events) result.events.add(ev);
            for (const [k, locVal] of cached.viewLocations) result.viewLocations.set(k, locVal);
          }
        }
      }
      for (const view of nativeOnlyOnWeb) {
        result.errors.push({
          file: view.file,
          line: 1,
          column: 1,
          ...result.viewLocations.get(view.name),
          id: 'view-web',
          message: `<${view.name}> was generated for native targets only. Add web to bake.config.ts targets, implement ${view.name}.web.js, and run bake native view gen.`,
        });
      }
    },
  };
  return { ...result, wrappers, plugin };
}

// Reconciler probes an optional AbortController and supplies its own cache cancellation fallback.
export function needsWebGlobal(ref, where) {
  return !(
    ref.guarded &&
    ref.name === 'AbortController' &&
    /\/react-reconciler\/cjs\/react-reconciler\.production\.js$/.test(where(ref.node.start).file)
  );
}
