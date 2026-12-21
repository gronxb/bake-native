import { parseSync, patternNames, SUPPORT } from '@bake-native/compiler';

export interface MigrationFlag {
  file: string;
  line: number;
  message: string;
}

type Edit = { start: number; end: number; text: string };
const landmarks = new Map([
  ['div', ''],
  ['section', ''],
  ['header', 'banner'],
  ['footer', 'contentinfo'],
  ['main', 'main'],
  ['nav', 'navigation'],
  ['article', 'article'],
  ['aside', 'complementary'],
]);

function domAdvice(node: any) {
  const member = node.computed ? node.property.value : node.property.name;
  const owner = node.object.name;
  if (
    owner === 'document' &&
    /^(querySelector(All)?|getElement(sBy(Name|TagName|ClassName)|ById)|createElement|body|documentElement)$/.test(
      member,
    )
  )
    return 'document.' + member + ' needs a View ref or declarative children';
  if ((owner === 'window' || owner === 'document') && /^(add|remove)EventListener$/.test(member))
    return owner + '.' + member + ' needs a View event handler or a platform subscription';
  if (/^(offset(Left|Top|Width|Height|Parent)|client(Width|Height)|getBoundingClientRect)$/.test(member))
    return member + ' needs View onLayout or a measured ref';
  if (/^(innerHTML|outerHTML|appendChild|removeChild|classList)$/.test(member))
    return member + ' needs declarative View children or styles';
}

const primitives = new Map(
  Object.entries({
    View: 'view',
    Text: 'text',
    Pressable: 'pressable',
    Image: 'image',
    ScrollView: 'scroll-view',
    List: 'list',
    TextInput: 'input',
    Switch: 'switch',
    Slider: 'slider',
    ActivityIndicator: 'spinner',
    Modal: 'modal',
    Svg: 'svg',
    WebView: 'webview',
    CustomView: 'custom',
  }),
);

function primitiveImports(program: any, pkg: string) {
  const tags = new Map<string, string>();
  const declarations = program.body.filter(
    (node: any) => node.type === 'ImportDeclaration' && node.source.value === pkg && node.importKind !== 'type',
  );
  for (const statement of declarations) {
    for (const spec of statement.specifiers) {
      const tag = primitives.get(spec.imported?.name);
      if (tag && spec.importKind !== 'type' && /^[A-Z]/.test(spec.local.name)) tags.set(spec.local.name, tag);
    }
  }

  // If a local binding can shadow an import, leave that name for manual migration.
  const shadowed: string[] = [];
  const retained = new Set<string>();
  function collect(node: any) {
    if (!node || typeof node !== 'object' || node.type === 'ImportDeclaration') return;
    if (node.type === 'Identifier') retained.add(node.name);
    if (node.type === 'JSXMemberExpression') retained.add(node.object.name);
    if (node.id) patternNames(node.id, shadowed);
    if (node.type === 'CatchClause') patternNames(node.param, shadowed);
    if (Array.isArray(node.params)) for (const param of node.params) patternNames(param, shadowed);
    for (const child of Object.values(node)) collect(child);
  }
  if (tags.size) collect(program);
  for (const name of shadowed) tags.delete(name);
  return { tags, retained, declarations };
}

function removeImports(source: string, declarations: any[], unused: Set<string>, edits: Edit[]) {
  for (const statement of declarations) {
    const specs = statement.specifiers;
    const keep = specs.filter((spec: any) => !unused.has(spec.local.name));
    if (keep.length === specs.length) continue;
    if (!keep.length) {
      const newline = /^\r?\n/.exec(source.slice(statement.end));
      edits.push({ start: statement.start, end: statement.end + (newline?.[0].length ?? 0), text: '' });
      continue;
    }
    if (keep.length === 1 && keep[0].type === 'ImportDefaultSpecifier') {
      edits.push({ start: keep[0].end, end: source.lastIndexOf('}', statement.source.start) + 1, text: '' });
      continue;
    }
    // Remove runs of adjacent specifiers with one comma, retaining the original formatting.
    for (let i = 0; i < specs.length; i++) {
      if (!unused.has(specs[i].local.name)) continue;
      const first = i;
      while (i + 1 < specs.length && unused.has(specs[i + 1].local.name)) i++;
      const next = specs[i + 1];
      edits.push({
        start: next ? specs[first].start : specs[first - 1].end,
        end: next?.start ?? specs[i].end,
        text: '',
      });
    }
  }
}

function mixedContent(children: any[], isText: (name: string) => boolean) {
  let text = false,
    other = false;
  function inspect(value: any) {
    if (value.type === 'JSXExpressionContainer') inspect(value.expression);
    if (value.type === 'JSXFragment') value.children.forEach(inspect);
    if (value.type === 'LogicalExpression') inspect(value.right);
    if (value.type === 'ConditionalExpression') {
      inspect(value.consequent);
      inspect(value.alternate);
    }
    if (value.type === 'JSXText' && value.value.trim()) text = true;
    if (value.type === 'Literal' && ['string', 'number'].includes(typeof value.value)) text = true;
    if (value.type === 'TemplateLiteral') text = true;
    if (value.type === 'JSXElement') {
      if (!isText(value.openingElement.name.name)) other = true;
    }
  }
  children.forEach(inspect);
  return text && other;
}

/** Plan edits against original parser offsets. Never print the AST or evaluate app code. */
export function migratePrimitives(file: string, source: string) {
  const flags: MigrationFlag[] = [];
  const edits: Edit[] = [];
  let converted = 0;
  function flag(start: number, message: string) {
    flags.push({ file, line: source.slice(0, start).split('\n').length, message });
  }
  if (/\.web\.[^.]+$/.test(file)) return { code: source, converted, flags };
  const { program, errors } = parseSync(file, source);
  if (errors.length) {
    flag(errors[0].labels[0]?.start ?? 0, 'Cannot parse source. ' + errors[0].message);
    return { code: source, converted, flags };
  }
  const octane = file.endsWith('.tsrx');
  const { tags, retained, declarations } = primitiveImports(
    program,
    octane ? '@bake-native/octane' : '@bake-native/react',
  );
  const rewritten = new Set<string>();
  const isText = (tag: string) => (tags.has(tag) ? tags.get(tag) === 'text' : tag === 'text' || tag === 'Text');
  const replace = (part: any, text: string) => edits.push({ start: part.start, end: part.end, text });
  function renameTag(node: any, tag: string, extra = '') {
    replace(node.openingElement.name, tag + extra);
    if (node.closingElement) replace(node.closingElement.name, tag);
    converted++;
  }

  function rewrite(node: any, inText: boolean, tag = node.openingElement.name.name): boolean | null {
    const opening = node.openingElement;
    if (opening.name.type !== 'JSXIdentifier') return false;
    if (isText(tag)) return true;
    const entry = SUPPORT.elements.unsupported[tag];
    if (!Object.hasOwn(SUPPORT.elements.unsupported, tag) || entry.svg || tag.startsWith('bake-')) return false;
    const attrs = new Map<string, any>();
    for (const attr of opening.attributes) if (attr.name) attrs.set(attr.name.name, attr);
    const manual = (reason: string) => {
      retained.add(opening.name.name);
      flag(node.start, '<' + opening.name.name + '> ' + reason + '. Use ' + entry.instead);
      return false;
    };
    const heading = /^h[1-6]$/.test(tag);
    const block = landmarks.has(tag);
    if (
      (block || heading || tag === 'span' || tag === 'p') &&
      mixedContent(node.children, (name) => isText(name) || (name === 'span' && !block))
    ) {
      manual('mixes text and elements. Group inline content in Text and lay out siblings in View');
      // Converting a nested paragraph to <text> would hide this conflict on the next pass.
      return null;
    }
    if (opening.attributes.some((attr: any) => attr.type === 'JSXSpreadAttribute'))
      return manual('has spread props that may override the conversion');
    if (tag === 'span' && !inText) return manual('needs an enclosing Text for inline layout');

    let primitive: string;
    let extra = '';
    const rename = new Map([['data-testid', 'testID']]);
    const type = attrs.get('type')?.value;
    const literalType = (type?.expression ?? type)?.value;
    if (block || heading || tag === 'p' || tag === 'span') {
      primitive = block ? 'view' : 'text';
      const role = heading ? 'heading' : landmarks.get(tag);
      if (role && !attrs.has('role') && !attrs.has('accessibilityRole')) extra += ' accessibilityRole="' + role + '"';
      if (heading && !attrs.has('aria-level')) extra += ' aria-level={' + tag[1] + '}';
    } else if (tag === 'img') {
      primitive = 'image';
      rename.set('src', 'source');
    } else if (tag === 'button') {
      if (attrs.has('type') && literalType !== 'button') return manual('requires explicit submit or reset behavior');
      primitive = 'pressable';
      rename.set('onClick', 'onPress');
    } else if (tag === 'input' || tag === 'textarea') {
      if (attrs.has('type') && literalType !== 'text') return manual('needs a control appropriate to its input type');
      if (node.children.some((c: any) => c.type !== 'JSXText' || c.value.trim()))
        return manual('needs an explicit defaultValue');
      if (opening.name.name === 'input' && !attrs.has('type') && !attrs.has('data-testid')) return false;
      primitive = 'input';
      if (tag === 'textarea' && !attrs.has('multiline')) extra = ' multiline';
    } else {
      return manual(
        tag === 'form'
          ? 'requires explicit submit handling'
          : tag === 'a'
            ? 'needs router navigation or Linking.openURL'
            : /^(ul|li|ol)$/.test(tag)
              ? 'requires explicit list markers'
              : 'needs a manual replacement',
      );
    }
    for (const [from, to] of rename) {
      if (attrs.has(from) && attrs.has(to)) return manual('has both ' + from + ' and ' + to);
    }
    renameTag(node, primitive, extra);
    for (const [from, to] of rename) if (attrs.has(from)) replace(attrs.get(from).name, to);
    if ((tag === 'button' || primitive === 'input') && attrs.has('type')) {
      const { start, end } = attrs.get('type');
      edits.push({ start: source[start - 1] === ' ' ? start - 1 : start, end, text: '' });
    }
    return primitive === 'text';
  }

  function visit(node: any, inText: boolean | null = false, svg = false) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'MemberExpression') {
      const advice = domAdvice(node);
      if (advice) flag(node.start, advice);
    }
    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const name = opening.name.name;
      const tag = tags.get(name);
      let text: boolean | null = false;
      if (inText === null || (name === 'Svg' && !tag)) {
        if (tag) retained.add(name);
        text = null;
      } else if (tag) {
        // TSRX omits typeArguments from the AST. Lowercase tags cannot carry JSX generics.
        const generic = opening.typeArguments || /^\s*</.test(source.slice(opening.name.end, opening.end));
        if (generic || svg) retained.add(name);
        else {
          if (tag === 'input') rewrite(node, inText, tag);
          else renameTag(node, tag);
          rewritten.add(name);
          text = tag === 'text';
        }
      } else if (svg) {
        if (name === 'text') renameTag(node, 'svg-text');
      } else text = rewrite(node, inText);
      visit(opening.attributes, false, svg);
      visit(node.children, text, svg || tag === 'svg' || name === 'svg');
      return;
    }
    for (const child of Object.values(node)) visit(child, inText, svg);
  }
  visit(program);
  for (const name of retained) rewritten.delete(name);
  removeImports(source, declarations, rewritten, edits);
  if (!edits.length) return { code: source, converted, flags };
  let cursor = 0;
  const chunks: string[] = [];
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    chunks.push(source.slice(cursor, start), text);
    cursor = end;
  }
  const code = chunks.join('') + source.slice(cursor);
  return { code, converted, flags };
}
