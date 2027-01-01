// React's JSX transform keeps source maps through tree shaking. Validate authored JSX at the
// live source positions, so an unsupported host hidden behind a later update is checked, while
// a host compiled out for this target is not. Both adapters use the same native support table.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import {
  checkElement,
  checkImageSourceSyntax,
  checkSafeAreaEdgesSyntax,
  decodeMappings,
  elementRefIssues,
  isNullishNode,
  lineStartsOf,
  parseSync,
  SUPPORT,
  targetSides,
  SWIFT_UI_TARGETS,
  MENU_WITH_LABEL,
  swiftClassMessage,
  UI_SWIFT_STYLE_KEYS,
  VIEW_ELEMENTS,
} from 'bake-native/compiler';
import {
  nameOf,
  propName,
  loc,
  bindings,
  isReactModule,
  reference,
  alternatives,
  isPlatform,
  rootParams,
} from './source-bindings.ts';
import { hiddenValueError, unsentEventIssue, unusedPropIssue } from '@bake-native/core/host';
import { modifierEntries, spreadProps } from './spread-props.ts';
import { checkComponentStyle, checkReactStyle, literal } from './style-check.ts';
import { REACT_UI, REACT_UI_ROOT } from './ui-table.ts';
import * as contract from '../src/primitives.contract.js';
import { reactViewWrapper } from './native-view-codegen.ts';
export { reactViewFiles, reactViewFiles as viewFiles } from './native-view-codegen.ts';
import { menuLabelIssues } from './swift-menu.ts';
import { jsxAttributes, inputIssue, intrinsicBinding, lowerViews, intrinsicComponent } from './intrinsics.ts';
import { jsxRuntime } from './host-calls.ts';
export { hostCalls } from './host-calls.ts';
import { checkReactList } from './react-list-check.ts';
import { createReactDomStubs } from './react-dom-stubs.ts';
import { hasMemberTag, namesEveryComponent } from './jsx-tags.ts';
import { instrumentCheckedHost, type CheckedHostEdit } from './checked-host-instrument.ts';
export * from '../src/primitives.contract.js';

export const firstFramePolicy = {
  requireVisibleContent: true,
  emptyFrameGuide:
    'Render visible text outside SVG, a painted foreground, or a filled or stroked SVG shape on the initial screen or in a synchronous Suspense fallback. Bundled and remote images decode asynchronously.',
};

const adapter = fileURLToPath(new URL('../src', import.meta.url)).replaceAll('\\', '/');
const checkedHost = `${adapter}/checked-host.js`;
const ownModule = (path) => path.startsWith(adapter + '/');

// The comment lowerViews puts before the first line. Places are counted without it.
const LOWERED_LEAD = /^\/\*\* @jsxImportSource \S+ \*\/ /;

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

export function reactRootParams(file, rel = 'src/App.tsx') {
  const source = readFileSync(file, 'utf8');
  return rootParams(parseSync(file, source).program, source, rel);
}

function walk(node, visit) {
  if (!node?.type) return;
  visit(node);
  for (const child of Object.values<any>(node)) {
    if (Array.isArray(child)) for (const n of child) walk(n, visit);
    else if (child?.type) walk(child, visit);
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
  const index = bindings(program, {
    sides: (root) => targetSides(root, { target, isPlatform, kept: (node) => live(node.start, node.end) }),
  });
  let scope = index;
  const report = (node: any, id: any, message: any, subject?: any) =>
    result.errors.push({ ...loc(file, source, node.start), id, subject, message });
  const native = target !== 'web';
  // Only app sources shared with native have a portable intrinsic host contract.
  const shared = native || !/(?:^|\/)node_modules\/|\.web\.[^.]+$/.test(file);
  const hostProps: any[] = [];
  // The pass that looks for places to instrument reports nothing, so it reads no styles.
  const styleContext = () => ({
    scope,
    native,
    file,
    source,
    loc,
    report,
    validateStyleProperty: contract.validateStyleProperty,
    styles: result.styles,
  });
  const checkStyle = (node: any, component: string | null, at: any, svgTag?: string) =>
    instrument || checkReactStyle(styleContext(), node, component, at, svgTag);
  const componentStyle = (attributes: any[]) => {
    if (instrument || !native) return;
    for (const { name, value } of attributes) if (name === 'style') checkComponentStyle(styleContext(), value);
  };

  function host(tagNode, attributes, use = tagNode, call?: any) {
    const binding = (shared && intrinsicBinding(tagNode)) || reference(tagNode, scope);
    const publicName = binding?.name ?? nameOf(tagNode);
    const name =
      binding?.module === '@bake-native/react/ui' && publicName === 'PickerItem' ? 'Picker.Item' : publicName;
    const isReactPkg = isReactModule(binding?.module);
    if (isReactPkg && name === 'List') {
      checkReactList(tagNode, attributes, scope, literal, report);
      componentStyle(attributes);
      result.events.add('layout');
      return;
    }
    const primitive = isReactPkg && Object.hasOwn(contract.primitiveProps, name);
    // A primitive's own check says the same. The others would lose the prop without a word.
    if (isReactPkg && !primitive)
      for (const { name: key, value, node: at } of attributes) {
        const refused =
          key && (unusedPropIssue(name, key)?.message ?? (key === 'hidden' && hiddenValueError(literal(value))));
        if (refused) report(at, 'react-prop', refused, key);
      }
    const view = binding && importedView?.(binding.module, binding.defaultImport ? 'default' : binding.name);
    // The root exports it too, with the same props. Its style and spreads are those of a primitive there.
    const uiFromRoot = isReactPkg && !primitive && Boolean(REACT_UI_ROOT[name]);
    const universal = uiFromRoot || binding?.module === '@bake-native/react/ui';
    const swift = binding?.module === '@bake-native/react/ui/swift-ui';
    const intrinsic =
      !binding && (tagNode.type === 'Literal' || (tagNode.type === 'JSXIdentifier' && /^[a-z]/.test(name)));
    // lowerViews turns <svg> into an imported Svg (possibly aliased) before the web transform.
    // On web Svg is the string 'svg'. The check gets the written tag, which can also be a component when the app runs.
    if (!native && shared && instrument && isReactPkg && name === 'Svg') {
      for (const attr of attributes)
        if (!attr.name && attr.node.type === 'JSXSpreadAttribute')
          instrument('spread', attr.value, source.slice(use.start, use.end));
      return;
    }
    if (!(view || primitive || universal || swift || (shared && intrinsic))) return componentStyle(attributes);
    if (view) {
      result.views.add(view.tag);
      result.viewLocations.set(view.name, loc(file, source, use.start));
    }
    if (intrinsic && attributes.some((a) => a.name === 'data-bake-view' || a.name === 'data-bake-props')) {
      report(
        tagNode,
        'view-marker',
        `<${name}> uses reserved native view attributes. Declare the view in native/views, run bake native view gen, and render its generated component.`,
        name,
      );
      return;
    }
    if (swift && !SWIFT_UI_TARGETS.includes(target)) {
      report(
        tagNode,
        'ui-swift-ui-target',
        `SwiftUI ${name} only renders on ${SWIFT_UI_TARGETS.join(' and ')}. Use @bake-native/react/ui here or guard it with import.meta.env.BAKE_TARGET.`,
        name,
      );
      return;
    }
    if (swift && name === 'Menu') {
      const written = attributes.flatMap((a) => spreadProps(a, scope));
      for (const { subject, node } of menuLabelIssues(written, (tag) => reference(tag, scope)?.name))
        report(node ?? tagNode, 'ui-prop', `${MENU_WITH_LABEL[subject]}.`, subject);
    }
    const props = [],
      handlers = [];
    // A host tag's spread is checked when the app runs.
    for (const attr of intrinsic ? attributes : attributes.flatMap((a) => spreadProps(a, scope))) {
      if (!attr.name) {
        if ((primitive || uiFromRoot) && attr.node.type === 'JSXSpreadAttribute') continue;
        if (intrinsic && attr.value && (native || (name === 'svg' && attr.node.type === 'JSXSpreadAttribute'))) {
          if (call && attr.value.type === 'SpreadElement') {
            instrument?.('element', call);
            continue;
          }
          if (use === tagNode || ['JSXIdentifier', 'Identifier'].includes(use.type)) {
            const expression =
              use === tagNode || tagNode.type === 'JSXIdentifier'
                ? JSON.stringify(name)
                : source.slice(use.start, use.end);
            instrument?.('spread', attr.value, expression);
            continue;
          }
          if (call) {
            instrument?.('element', call);
            continue;
          }
        }
        report(attr.node, 'markup-spread', `Pass props to <${name}> explicitly so the build can check their names.`);
        continue;
      }
      const { name: key, value, node: at } = attr;
      if (key === 'key') continue;
      if (tagNode.name === 'input' && key === 'type') {
        const issue = inputIssue(literal(value), target);
        if (issue) report(at, issue.id, issue.message, issue.subject);
        continue;
      }
      if (swift && key === 'modifiers') {
        for (const part of modifierEntries(value, scope)) {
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
              part?.type === 'SpreadElement'
                ? 'Spread only arrays that are written in the source, such as ...(on ? [padding()] : []), so the build can check each native modifier.'
                : 'Use exported SwiftUI modifier helpers such as padding() or frame() so the build can check the native modifier.',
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
        if (key === 'style') checkStyle(value, null, at);
      } else if (primitive) {
        const handled = native && alternatives(value, scope).some((branch) => !isNullishNode(branch));
        const unsent = handled && unsentEventIssue(key, target);
        if (unsent) {
          report(at, unsent.id, unsent.message, key);
          continue;
        }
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
        const spec = uiFromRoot ? REACT_UI_ROOT[name] : universal ? REACT_UI[name] : contract.SWIFT_UI_COMPONENTS[name];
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
        const drawnBySwift = universal && !uiFromRoot && SWIFT_UI_TARGETS.includes(target) && name !== 'Host';
        if (drawnBySwift && REACT_UI_ROOT[name] && supported?.includes(key) && /^class(?:Name)?$/.test(key))
          report(at, 'ui-style', `${swiftClassMessage(name, key, target, '@bake-native/react')}.`, key);
        if (key === 'style' && supported?.includes(key) && !drawnBySwift) componentStyle([{ name: key, value }]);
        if (drawnBySwift && key === 'style') {
          for (const val of alternatives(value, scope))
            if (
              val?.type !== 'ObjectExpression' ||
              val.properties.some((p) => p.type !== 'Property' || !UI_SWIFT_STYLE_KEYS.includes(propName(p)))
            ) {
              report(at, 'ui-style', `Use a SwiftUI-supported style on ${name}: ${UI_SWIFT_STYLE_KEYS.join(', ')}.`);
            }
        }
      } else if (intrinsic && key !== 'children') {
        const prop = key === 'className' ? 'class' : key;
        props.push([prop, typeof v === 'string' ? v : null]);
        if (/^on[A-Z]/.test(key)) {
          handlers.push(key);
          const event = SUPPORT.events.supported[key]?.event;
          if (event) result.events.add(event);
        }
      }
      if (key === 'style' && (primitive || intrinsic)) {
        checkStyle(
          value,
          primitive ? name : null,
          at,
          !primitive && SUPPORT.elements.supported[name]?.svg ? name : undefined,
        );
      }
    }
    if ((primitive || intrinsic) && attributes.some((a) => !a.name || a.name === 'ref' || /^on[A-Z]/.test(a.name)))
      hostProps.push({
        primitive: primitive ? name : undefined,
        attrs: attributes,
        expand: (value) => alternatives(value, index, new Set(), false, true),
      });
    if (intrinsic) {
      if (VIEW_ELEMENTS.has(name)) result.views.add(name);
      for (const i of checkElement(name, props, handlers, target)) {
        const at = attributes.find((a) => a.name === i.subject)?.node ?? tagNode;
        report(at, i.id, i.message, i.subject);
      }
    }
  }

  // `site`: where the element is created (JSX, a createElement call) or cloned. An element type the
  // build cannot resolve is checked there when the app runs (checked-host.js).
  function checkTag(node: any, attrs: any, method: CheckedHostEdit['method'], site: any) {
    if (node.type === 'JSXIdentifier' && /^[a-z]/.test(node.name)) return host(node, attrs);
    const local = node.type === 'JSXIdentifier' ? { ...node, type: 'Identifier' } : node;
    // Keep indexed tag lookups intact so each unresolved lookup reports once.
    for (const tag of alternatives(local, scope, new Set(), false)) {
      if (!tag) continue;
      if (tag.type === 'Literal' && typeof tag.value !== 'string') {
        report(node, 'react-element', 'Use a supported host tag or a React component for the element type.');
        continue;
      }
      if (shared && tag.type !== 'Literal' && !reference(tag, scope)) {
        componentStyle(attrs);
        // Keep web component props and explicit JSX members such as <Dialog.Root />.
        if (!native) {
          if (tag.type === 'JSXMemberExpression') continue;
          const { params } = scope.at(tag);
          if (tag.type === 'Identifier' && params.has(tag.name)) continue;
          if (tag.type === 'MemberExpression' && !tag.computed && params.has(tag.object.name)) continue;
        }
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
        if (
          (tag.type === 'MemberExpression' || tag.type === 'JSXMemberExpression') &&
          ['Provider', 'Consumer'].includes(nameOf(tag.property))
        ) {
          const objRef = reference(tag.object, scope);
          if (objRef?.module && /^(?:\.\.?\/|\/|@\/|~\/)/.test(objRef.module)) continue;
          const owner = scope.at(tag).values.get(tag.object?.name);
          const ownerFactory = owner?.type === 'CallExpression' ? reference(owner.callee, scope) : null;
          if (ownerFactory?.module === 'react' && ownerFactory.name === 'createContext') continue;
        }
        // On web only JSX is checked: createElement and cloneElement calls are the browser's own.
        if (native || method.startsWith('jsx')) instrument?.(method, site);
        continue;
      }
      host(tag, attrs, node, method === 'element' ? site : undefined);
    }
  }

  // JSX written as a child or an attribute value: an expression there needs braces.
  const embedded = new Set<any>();
  walk(program, (n) => {
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') for (const child of n.children) embedded.add(child);
    if (n.type === 'JSXAttribute') embedded.add(n.value);
    if (n.type !== 'JSXElement' && n.type !== 'CallExpression') return;
    scope = index.at(n);
    if (n.type === 'JSXElement' && live(n.openingElement.start, n.openingElement.end)) {
      const opening = n.openingElement;
      if (shared && opening.name?.type === 'JSXIdentifier' && opening.name.name === 'table') {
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
      checkTag(opening.name, jsxAttributes(n), embedded.has(n) ? 'jsx-child' : 'jsx', n);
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
      (binding?.module === 'react' && binding.name === 'createElement') || jsxRuntime(binding?.module, binding?.name);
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
        if (original?.type === 'JSXElement') checkTag(original.openingElement.name, attrs, 'clone', n);
        else if (native) instrument?.('clone', n);
      }
    } else checkTag(tag, attrs, 'element', n);
  });
  if (native && hostProps.length) {
    for (const i of elementRefIssues(program, new Set(), [], undefined, undefined, hostProps, target))
      if (live(i.start, i.start + 1)) report(i, i.id, i.message, i.subject);
  }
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
    const lookup: any = (specifier, name, seen) => exported.get(modules.get(specifier))?.(name, seen);
    lookup.cacheKey = [...modules.entries()].map(([k, v]) => `${k}:${v}`).join(',');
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
  const isReactInternal = (p: string) =>
    ownModule(p) || /\/node_modules\/(?:react|react-dom|react-reconciler|scheduler)\//.test(p);
  const reactDomStubs = createReactDomStubs({ root, adapter, isInternal: isReactInternal });
  const plugin = {
    name: 'bake-react-capabilities',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!importer) return;
      if (target === 'web') return;
      const subpathStub = reactDomStubs.resolveSubpath(id, importer);
      if (subpathStub) return subpathStub;
      if (id !== 'react-dom') return;
      const namedStub = reactDomStubs.resolveRootNamed(importer);
      if (namedStub) return namedStub;
      return `${adapter}/dom.js`;
    },
    load(id) {
      return reactDomStubs.load(id);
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
        const jsx = isJsxFile && (!namesEveryComponent(code) || (target !== 'web' && hasMemberTag(code)));
        const spread = isJsxFile && code.includes('...') && (target !== 'web' || /[sS]vg/.test(code));
        if (
          view ||
          !/\.[cm]?[jt]sx?$/.test(path) ||
          !(jsx || spread || (target !== 'web' && /cloneElement|createElement|jsx/.test(code)))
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
          const lead = LOWERED_LEAD.exec(code)?.[0].length ?? 0;
          const place = (name, source, offset) => loc(name, source.slice(lead), offset - lead);
          return instrumentCheckedHost(code, file, target, checkedHost, edits.values(), place);
        });
      },
    },
    async generateBundle(options, bundle) {
      result.errors.length = result.styles.length = 0;
      result.events.clear();
      result.views.clear();
      result.viewLocations.clear();
      const imports = await viewImports(this, wrappers);
      const nativeOnlyOnWeb = new Set<any>();
      const chunks = Object.values<any>(bundle).filter((chunk) => chunk.type === 'chunk');
      result.errors.push(...reactDomStubs.survivingFindings(chunks));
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
            !(
              /createElement|cloneElement|jsx(?:-dev)?-runtime|StyleSheet/.test(source) ||
              (isJsxFile && /<[A-Za-z_>$/]/.test(source))
            )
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
            const relFile = relative(root, path).replaceAll('\\', '/');
            const viewImportsMap = imports.get(normalized);
            const checkKey = createHash('sha256')
              .update(
                `${target}\0${adapterUI ? 1 : 0}\0${relFile}\0${source}\0${offsets.join(',')}\0${viewImportsMap?.cacheKey ?? ''}`,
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
              checkSource(source, relFile, target, live, local, adapterUI, viewImportsMap);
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
  return { ...result, wrappers, plugin, lowerViews, intrinsicComponent };
}
