// Built-in views as host elements on native targets (`bake build`, `bake dev`).
//
// `View`, `SafeAreaView`, `Text`, `Image` and `Pressable` render one host element
// (primitives.js). As a component each one costs React a fiber and a render of its own on top of
// the host element's. On a native target none of them uses a hook, so the element can be made
// where the view is written. This rewrite does that to the module after the JSX transform:
//
//   jsx(View, { className: 'row', style }, id)
//     →  jsx("bake-container", View.$$bakeHost({ className: 'row', style }), id)
//
// `$$bakeHost` is the function the component itself calls for its host element's props, so a
// rewritten view and a component render the same element, and the adapter checks both where it
// checks at all (checked.js). It runs in the render of the component the view is written in: an
// unsupported value is reported at that line.
//
// A call is rewritten only for jsx, jsxs or jsxDEV from the React or BakeNative runtime, the
// view imported by name from @bake-native/react, and props written one by one (no spread, no
// computed name, no `key` among them). Anything else keeps the component: `createElement(View,
// props)`, a namespace import, and every use in a file that names the view anywhere but as the
// type of such a call (`const Box = View`, `memo(View)`, a local `View`). The fail-closed checks
// read the authored source (compiler.ts) and are the same for both.
//
// A `View` or a `Text` whose props need no conversion calls `$$bakeAsWritten` in the place of
// `$$bakeHost` (readAsWritten below): on a device that function returns the props object as it is.
//
// The change keeps the module's source map: every character that stays maps to where it was.

import { passesThrough } from '../src/style.js';

const PACKAGES = new Set(['@bake-native/react', 'react-native']);
export function jsxRuntime(module: string, name: string) {
  return /^(?:@bake-native\/)?react\/jsx-runtime$/.test(module)
    ? name === 'jsx' || name === 'jsxs'
    : /^(?:@bake-native\/)?react\/jsx-dev-runtime$/.test(module) && name === 'jsxDEV';
}
/** The host element of each primitive on a native target (primitives.js). */
export const HOST_TAGS = {
  View: 'bake-container',
  SafeAreaView: 'bake-container',
  Text: 'bake-text',
  Image: 'bake-image',
  Pressable: 'bake-container',
};

function walk(node: any, visit: any, parent?: any, key?: any) {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node, parent, key) === false) return;
  for (const k of Object.keys(node)) {
    const child = node[k];
    if (Array.isArray(child)) for (const c of child) walk(c, visit, node, k);
    else if (child && typeof child === 'object') walk(child, visit, node, k);
  }
}

const name = (property) => property.key.name ?? property.key.value;

/**
 * Whether the props of a view are its host element's props as they are written: a `View` or a
 * `Text` (on a native target neither adds a default), with no prop but `className`, `children`
 * and a `style` that is an object written in place, each of its properties one the host has under
 * the same name with the same value (style.js passesThrough). primitives.js asWritten checks the
 * types of the values when the view renders.
 */
function readAsWritten(view, props) {
  if (view !== 'View' && view !== 'Text') return false;
  for (const prop of props.properties) {
    const key = name(prop);
    if (key === 'className' || key === 'children') continue;
    if (key !== 'style' || prop.value.type !== 'ObjectExpression') return false;
    for (const declaration of prop.value.properties) {
      if (
        declaration.type !== 'Property' ||
        declaration.computed ||
        declaration.kind !== 'init' ||
        declaration.method ||
        !passesThrough(view, name(declaration))
      )
        return false;
    }
  }
  return true;
}

/**
 * The edits ([start, end, text], in source order) that put host elements in the place of the
 * built-in view calls of `program`, a module after the JSX transform. Null when there are none.
 */
export function hostCallEdits(program, native = true) {
  const edits = [];
  const fallback = new Set();
  const dev = new Set();
  const views = new Map(),
    runtime = new Set();
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ImportSpecifier') continue;
      const imported = specifier.imported.name ?? specifier.imported.value;
      if (PACKAGES.has(statement.source.value) && Object.hasOwn(HOST_TAGS, imported))
        views.set(specifier.local.name, imported);
      if (jsxRuntime(statement.source.value, imported)) {
        runtime.add(specifier.local.name);
        if (imported === 'jsxDEV') dev.add(specifier.local.name);
      }
      // Automatic JSX with a key after a spread imports createElement from the
      // import source root. Keep this site intact, without disqualifying siblings.
      if (imported === 'createElement' && ['react', '@bake-native/react'].includes(statement.source.value)) {
        fallback.add(specifier.local.name);
        if (statement.source.value === '@bake-native/react' && statement.specifiers.length === 1)
          edits.push([statement.source.start, statement.source.end, '"react"']);
      }
    }
  }
  if (!native || !views.size || !runtime.size) return edits.length ? edits : null;
  const uses = [];
  walk(program, (node, parent, key) => {
    if (node.type === 'ImportDeclaration') return false;
    if (node.type !== 'Identifier' || !(runtime.has(node.name) || views.has(node.name))) return;
    // A name that is no reference: a member's property, an object's or a class's key.
    if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
    if (
      (parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') &&
      key === 'key' &&
      !parent.computed &&
      !parent.shorthand
    )
      return;
    uses.push({ node, parent, key });
  });
  // The runtime's functions: anything but a call of one (the function as a value, another
  // binding of its name) leaves that name alone.
  for (const { node, parent, key } of uses) {
    if (runtime.has(node.name) && !(parent.type === 'CallExpression' && key === 'callee')) runtime.delete(node.name);
  }
  // The views: anything but the type of an element (the component as a value, another binding of
  // its name) keeps the component for every use of that name.
  const calls = [];
  for (const { node, parent, key } of uses) {
    if (!views.has(node.name)) continue;
    if (
      parent.type === 'CallExpression' &&
      key === 'arguments' &&
      parent.arguments[0] === node &&
      parent.callee.type === 'Identifier' &&
      (runtime.has(parent.callee.name) || fallback.has(parent.callee.name))
    ) {
      if (!fallback.has(parent.callee.name)) calls.push(parent);
    } else views.delete(node.name);
  }
  for (const call of calls) {
    const [type, props] = call.arguments;
    if (!views.has(type.name)) continue;
    if (props?.type !== 'ObjectExpression' || call.arguments.length > (dev.has(call.callee.name) ? 6 : 3)) continue;
    if (
      !props.properties.every(
        (p) => p.type === 'Property' && !p.computed && p.kind === 'init' && !p.method && name(p) !== 'key',
      )
    )
      continue;
    const view = views.get(type.name);
    if (
      view === 'Pressable' &&
      props.properties.some((p) => {
        const k = name(p);
        if (k === 'onLongPress') return true;
        if (k === 'style') {
          return (
            p.value.type !== 'ObjectExpression' && p.value.type !== 'ArrayExpression' && p.value.type !== 'Literal'
          );
        }
        if (k === 'children') {
          const isStaticChild =
            p.value.type === 'Literal' ||
            p.value.type === 'TemplateLiteral' ||
            p.value.type === 'ArrayExpression' ||
            (p.value.type === 'CallExpression' &&
              p.value.callee?.type === 'Identifier' &&
              runtime.has(p.value.callee.name));
          return !isStaticChild;
        }
        return false;
      })
    )
      continue;
    const host = readAsWritten(view, props) ? '$$bakeAsWritten' : '$$bakeHost';
    edits.push([type.start, type.end, JSON.stringify(HOST_TAGS[view])]);
    edits.push([props.start, props.start, `/* @__PURE__ */ ${type.name}.${host}(`]);
    edits.push([props.end, props.end, ')']);
  }
  return edits.length ? edits.sort((a, b) => a[0] - b[0] || a[1] - b[1]) : null;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function vlq(out, value) {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  do {
    const digit = rest & 31;
    rest >>>= 5;
    out.push(BASE64[rest ? digit | 32 : digit]);
  } while (rest);
}

/**
 * `code` with `edits` applied and the source map of the change. An edit is [start, end, text],
 * in source order, within one line. Every character that stays has a segment of its own, and
 * what replaces a token keeps the token's place, so a map composed with this one keeps every
 * position the earlier map had (compiler.ts reads them to tell live source from compiled-out).
 */
export function applyEdits(code, edits, source) {
  let out = '';
  const mappings = [];
  // The place in `code` (offset, line, column), the column in the output line, and the last
  // segment written (source map fields are relative to it).
  let at = 0,
    line = 0,
    column = 0,
    generated = 0,
    lastGenerated = 0,
    lastLine = 0,
    lastColumn = 0;
  const segment = () => {
    if (mappings.length && mappings[mappings.length - 1] !== ';') mappings.push(',');
    vlq(mappings, generated - lastGenerated);
    vlq(mappings, 0);
    vlq(mappings, line - lastLine);
    vlq(mappings, column - lastColumn);
    lastGenerated = generated;
    lastLine = line;
    lastColumn = column;
  };
  const keep = (end) => {
    for (; at < end; at++) {
      const ch = code[at];
      out += ch;
      if (ch === '\n') {
        mappings.push(';');
        line++;
        column = generated = lastGenerated = 0;
        continue;
      }
      segment();
      generated++;
      column++;
    }
  };
  for (const [start, end, text] of edits) {
    keep(start);
    if (end > start) segment();
    out += text;
    generated += text.length;
    column += end - start;
    at = end;
  }
  keep(code.length);
  return { code: out, map: { version: 3, sources: [source], names: [], mappings: mappings.join('') } };
}

/**
 * The Vite plugin: after the JSX transform, for the app's and its dependencies' modules. On the web it
 * only takes `createElement` from `react`. There it must run before Vite's development server turns the
 * import into a file path, and `order: 'post'` comes after that.
 */
export function hostCalls(native = true) {
  return {
    name: 'bake-react-host-calls',
    enforce: 'post',
    transform: {
      order: native ? ('post' as const) : null,
      filter: { code: /@bake-native\/react|react-native/ },
      handler(code, id) {
        if (!code.includes('@bake-native/react') && !code.includes('react-native')) return null;
        let program;
        try {
          program = this.parse(code);
        } catch {
          return null;
        }
        const edits = hostCallEdits(program, native);
        return edits && applyEdits(code, edits, id);
      },
    },
  };
}
