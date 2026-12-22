import { fileURLToPath } from 'node:url';
import MagicString from 'magic-string';
import { authoringIssue, checkElement, parseSync, pressableStyleDisplayWarnings } from 'bake-native/compiler';
import { bindings, loc, reference, propName, nameOf, unwrap } from './source-bindings.ts';

const components = new Map(
  Object.entries({
    view: 'View',
    text: 'Text',
    pressable: 'Pressable',
    image: 'Image',
    'scroll-view': 'ScrollView',
    list: 'List',
    input: 'TextInput',
    switch: 'Switch',
    slider: 'Slider',
    spinner: 'ActivityIndicator',
    modal: 'Modal',
    svg: 'Svg',
    webview: 'WebView',
    custom: 'CustomView',
  }),
);
const tags = new Map([...components].map(([tag, component]) => [component, tag]));

const svgCheck = fileURLToPath(new URL('../src/plain-style.js', import.meta.url)).replaceAll('\\', '/');

/** A style whose every value is written in place, so it cannot hold a signal. */
function writtenStyle(node) {
  if (node?.type !== 'ObjectExpression') return node?.type === 'Literal';
  return node.properties.every((p) => p.type === 'Property' && writtenValue(p.value));
}
const writtenValue = (node) =>
  node.type === 'Literal' || node.type === 'TemplateLiteral' || node.type === 'UnaryExpression';

export function intrinsicComponent(opening) {
  return components.get(opening.name.name);
}

// The capability checker reads the original JSX through the composed source map.
export function intrinsicBinding(node) {
  const name = node.type === 'JSXIdentifier' && components.get(node.name);
  if (name && name !== 'Svg') return { module: '@bake-native/react', name };
}

export function jsxAttributes(n) {
  const opening = n.openingElement;
  const attrs = opening.attributes.flatMap((a) => {
    if (a.type !== 'JSXSpreadAttribute')
      return [{ name: nameOf(a.name), node: a, value: a.value ? unwrap(a.value) : { type: 'Literal', value: true } }];
    const fields = a.argument.type === 'ObjectExpression' ? a.argument.properties : null;
    return fields?.every((p) => p.type === 'Property' && typeof propName(p) === 'string')
      ? fields.map((p) => ({ name: propName(p), node: p, value: p.value }))
      : [{ node: a, value: a.argument }];
  });
  for (const child of n.children) {
    if (child.type === 'JSXText' && !child.value.trim()) continue;
    attrs.push({ name: 'children', node: child, value: unwrap(child) });
  }
  return attrs;
}

export function inputIssue(value, target) {
  if (value !== 'text') return checkElement('input', [['type', value ?? null]], [], target)[0];
}

export function lowerViews(
  code: string,
  file: string,
  target: string,
  _web = false,
  authoring: { importSource?: string; warn?: (message: string) => void } | null = {},
) {
  if (!authoring || /\.web\.[^.]+$/.test(file) || (!code.includes('<') && !code.includes('createElement'))) return null;
  const { program, errors } = parseSync(file, code);
  if (errors.length) return null;
  const scope = bindings(program);
  const output = new MagicString(code);
  const warned = new Set<string>();
  const imports = new Map<string, string>();
  const where = (node) => file + ':' + loc(file, code, node.start).line + ': ';
  let jsx = false;
  let checker = '';
  // On the web an SVG element's style goes straight to React DOM: check it for a signal first.
  function checkSvgStyle(opening) {
    for (const attr of opening.attributes) {
      const spread = attr.type === 'JSXSpreadAttribute';
      if (!spread && attr.name.name !== 'style') continue;
      const value = spread ? attr.argument : unwrap(attr.value);
      if (!value || (!spread && writtenStyle(value))) continue;
      if (!checker) for (checker = '__bakeSvg'; code.includes(checker);) checker += '_';
      output
        .appendLeft(value.start, `${checker}.${spread ? 'plainProps' : 'plainStyle'}(`)
        .prependRight(value.end, ')');
    }
  }
  function alias(component: string) {
    if (!imports.has(component)) {
      let local = component;
      while (new RegExp('\\b' + local + '\\b').test(code)) local = 'Bake' + local;
      imports.set(component, local);
    }
    return imports.get(component)!;
  }
  function visit(node, inSvg = false) {
    if (!node?.type) return;
    if (node.type === 'CallExpression') {
      const tag = node.arguments[0];
      const component = tag?.type === 'Literal' && components.get(tag.value);
      if (component) {
        const ref = reference(node.callee, scope);
        const callee = node.callee;
        const local = scope.at(node);
        const globalFactory =
          (callee.type === 'Identifier' && callee.name === 'createElement' && !local.has('createElement')) ||
          (callee.type === 'MemberExpression' &&
            callee.object.name === 'React' &&
            nameOf(callee.property) === 'createElement' &&
            !local.has('React'));
        if (globalFactory || (ref?.module === 'react' && ref.name === 'createElement'))
          throw new Error(
            where(node) + `Use JSX <${tag.value}> or <${component}> instead of createElement('${tag.value}').`,
          );
      }
    }
    if (node.type === 'JSXFragment') jsx = true;
    if (node.type === 'JSXElement') {
      jsx = true;
      const opening = node.openingElement;
      const name = opening.name;
      const tag = name.type === 'JSXIdentifier' ? name.name : undefined;
      const binding = !tag || /^[A-Z]/.test(tag) ? reference(name, scope) : undefined;
      const imported = binding?.module === '@bake-native/react' && tags.get(binding.name);
      if (imported && tag && !warned.has(tag) && !(imported === 'list' && opening.typeArguments)) {
        warned.add(tag);
        authoring?.warn?.(where(node) + `prefer <${imported}> to <${tag}>.`);
      }
      const isPressable =
        tag === 'pressable' ||
        ((binding?.module === '@bake-native/react' || binding?.module === 'react-native') &&
          binding.name === 'Pressable');
      if (isPressable && authoring?.warn) {
        for (const item of pressableStyleDisplayWarnings(opening)) {
          authoring.warn(where({ start: item.start }) + item.message);
        }
      }
      if (tag && /^[a-z]/.test(tag) && !tag.startsWith('bake-')) {
        const issue = authoringIssue(tag, inSvg);
        if (issue) throw new Error(where(node) + issue);
        if (tag === 'input') {
          const type = opening.attributes.find((a) => a.name?.name === 'type');
          if (type) {
            const value = (type.value?.expression ?? type.value)?.value;
            const problem = inputIssue(value, target);
            if (problem) throw new Error(where(type) + problem.message);
            output.remove(type.start, type.end);
          }
        }
        const component = intrinsicComponent(opening);
        const local = tag === 'svg-text' ? 'text' : component && alias(component);
        if (local) {
          output.overwrite(name.start, name.end, local);
          const close = node.closingElement?.name;
          if (close) output.overwrite(close.start, close.end, local);
        }
      }
      const svg = tag === 'svg' || imported === 'svg';
      if (target === 'web' && (svg || (inSvg && tag && /^[a-z]/.test(tag)))) checkSvgStyle(opening);
      visit(opening, inSvg);
      for (const child of node.children) visit(child, inSvg || svg);
      return;
    }
    for (const child of Object.values<any>(node)) {
      if (Array.isArray(child)) for (const item of child) visit(item, inSvg);
      else if (child?.type) visit(child, inSvg);
    }
  }
  visit(program);
  if (!jsx) return null;
  const specs = [...imports].map(([name, local]) => (name === local ? name : name + ' as ' + local));
  // Leave file directives and JSX pragmas ahead of all imports.
  const source = authoring.importSource ?? '@bake-native/react';
  if (specs.length || checker) {
    const first = program.body.find((statement) => !statement.directive);
    if (checker) output.appendLeft(first.start, `import * as ${checker} from ${JSON.stringify(svgCheck)};\n`);
    if (specs.length) output.appendLeft(first.start, `import { ${specs.join(', ')} } from '${source}';\n`);
  }
  if (!code.includes('@jsxImportSource')) output.prepend(`/** @jsxImportSource ${source} */\n`);
  return { code: output.toString(), map: output.generateMap({ hires: true }), count: imports.size };
}
