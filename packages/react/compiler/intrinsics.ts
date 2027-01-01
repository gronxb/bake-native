import MagicString from 'magic-string';
import {
  authoringError,
  authoringIssue,
  checkElement,
  parseSync,
  pressableStyleDisplayWarnings,
} from 'bake-native/compiler';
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
  authoring: {
    importSource?: string;
    warn?: (message: string) => void;
    /** Takes each refused place, so that one build reports them all. Without it the first one is thrown. */
    refuse?: (error: Error) => void;
  } | null = {},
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
  function refuse(issue: Parameters<typeof authoringError>[0], start: number, name = start) {
    const error = Object.assign(authoringError(issue, file, code, start), { nameLine: loc(file, code, name).line });
    if (!authoring?.refuse) throw error;
    authoring.refuse(error);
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
      const svgText = !component && typeof tag?.value === 'string' && authoringIssue(tag.value, false);
      const refused = svgText && svgText.id === 'element-text' ? svgText : undefined;
      if (component || refused) {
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
          refuse(
            refused ?? {
              id: 'element-create',
              subject: tag.value,
              message: `Use JSX <${tag.value}> or <${component}> instead of createElement('${tag.value}').`,
            },
            node.start,
            tag.start,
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
        if (issue) refuse(issue, node.start);
        if (tag === 'input') {
          const type = opening.attributes.find((a) => a.name?.name === 'type');
          if (type) {
            const value = (type.value?.expression ?? type.value)?.value;
            const problem = inputIssue(value, target);
            if (problem) refuse(problem, type.start);
            output.remove(type.start, type.end);
          }
        }
        const component = intrinsicComponent(opening);
        const local = component && alias(component);
        if (local) {
          output.overwrite(name.start, name.end, local);
          const close = node.closingElement?.name;
          if (close) output.overwrite(close.start, close.end, local);
        }
      }
      visit(opening, inSvg);
      for (const child of node.children) visit(child, inSvg || tag === 'svg' || imported === 'svg');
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
  // Nothing here adds a line: that would move the place of every error below it.
  const source = authoring.importSource ?? '@bake-native/react';
  if (specs.length) {
    const first = program.body.find((statement) => !statement.directive);
    output.appendLeft(first.start, `import { ${specs.join(', ')} } from '${source}'; `);
  }
  if (!code.includes('@jsxImportSource')) output.prepend(`/** @jsxImportSource ${source} */ `);
  return { code: output.toString(), map: output.generateMap({ hires: true }), count: imports.size };
}
