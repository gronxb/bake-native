import { parseSync, patternNames, SUPPORT } from '@bake-native/compiler';
import { svgTextIssue } from '@bake-native/core/host';
import { labelledControl, pickerItems, staticControls, valueHandler } from './migrate-controls.ts';
import { staticPopovers } from './migrate-popovers.ts';
import { Appearance, externalRules, scopedCss, scopedRules } from './migrate-appearance.ts';
import { type Primitive, migrationSources } from './migrate-defaults.ts';
import {
  type CssContext,
  type ElementStyleAnalysis,
  type ParentLayout,
  analyzeElementStyles,
  blockToFlexColumnHazard,
  isInlineChildElement,
  layoutForUnconvertedParent,
  parentLayoutForPrimitive,
  parseCssContext,
  planDefaultStyleEdits,
} from './migrate-styles.ts';

export interface MigrationFlag {
  file: string;
  line: number;
  message: string;
}

export interface MigrateOptions {
  /** Read-only project or imported CSS used to resolve resets and class rules without editing the sheet. */
  contextCss?: string;
  /** Explicitly indicate whether a Preflight reset is active. */
  preflight?: boolean;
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

function rnViewImports(program: any) {
  const names = new Set<string>();
  const declarations = program.body.filter(
    (node: any) =>
      node.type === 'ImportDeclaration' && node.source.value === 'react-native' && node.importKind !== 'type',
  );
  for (const statement of declarations) {
    for (const spec of statement.specifiers) {
      if (spec.imported?.name === 'View' && spec.importKind !== 'type' && /^[A-Z]/.test(spec.local.name)) {
        names.add(spec.local.name);
      }
    }
  }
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
  if (names.size) collect(program);
  for (const name of shadowed) names.delete(name);
  return { names, retained, declarations };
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
export function migratePrimitives(file: string, source: string, css?: string, options?: MigrateOptions) {
  if (file.endsWith('.tsrx') && !file.endsWith('.web.tsrx') && source.includes('showPopover')) {
    const { program, errors } = parseSync(file, source);
    const panel = !errors.length && staticPopovers(program, source);
    if (panel) {
      const result = migrateElements(file, applyEdits(source, panel.edits), css, options);
      return { ...result, converted: result.converted + panel.converted };
    }
  }
  return migrateElements(file, source, css, options);
}

function migrateElements(file: string, source: string, css?: string, options?: MigrateOptions) {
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
  const rnViews = rnViewImports(program);
  const rnRewritten = new Set<string>();
  const sheet = new Appearance(css ? externalRules(css) : []);
  const makeCssContext = (localCss?: string): CssContext => {
    const ctx = parseCssContext(
      options?.contextCss ? { css: options.contextCss, writable: false } : undefined,
      css ? { css, writable: true } : undefined,
      localCss ? { css: localCss, writable: true } : undefined,
    );
    return options?.preflight ? { ...ctx, preflight: true } : ctx;
  };
  let currentCss = makeCssContext();
  let scope = new Appearance([]);
  const scopes = [scope];
  const pendingDefaults: {
    node: any;
    tag: string;
    analysis: Extract<ElementStyleAnalysis, { uncertain: false }>;
    scope: Appearance;
  }[] = [];
  const slots = staticControls(program);
  let stateIndex = 0;
  function state(node: any, prop: string, initial: boolean | string) {
    const pos = slots.get(node)!;
    do stateIndex++;
    while (source.includes('control' + stateIndex) || source.includes('setControl' + stateIndex));
    const name = 'control' + stateIndex;
    const setter = 'setControl' + stateIndex;
    const indent = /[ \t]*$/.exec(source.slice(0, pos))![0];
    const text = 'const [' + name + ', ' + setter + '] = useState(' + JSON.stringify(initial) + ');\n' + indent;
    edits.push({ start: pos, end: pos, text });
    return ' ' + prop + '={' + name + '} onValueChange={' + setter + '}';
  }
  const labels = new Map<object, string>();
  const flexChildren = new Set<object>();
  const pickers = new Set<object>();
  const assets = new Map<string, string>();
  let assetId = 0;
  const rewritten = new Set<string>();
  const isText = (tag: string) => (tags.has(tag) ? tags.get(tag) === 'text' : tag === 'text' || tag === 'Text');
  const replace = (part: any, text: string) => edits.push({ start: part.start, end: part.end, text });
  function renameTag(node: any, tag: string, extra = '') {
    replace(node.openingElement.name, tag + extra);
    if (node.closingElement) replace(node.closingElement.name, tag);
    converted++;
  }

  function rewrite(
    node: any,
    inText: boolean,
    parentLayout: ParentLayout,
    tag = node.openingElement.name.name,
  ): { inText: boolean | null; childLayout: ParentLayout } {
    const opening = node.openingElement;
    if (opening.name.type !== 'JSXIdentifier') return { inText: false, childLayout: 'unknown' };
    if (isText(tag)) return { inText: true, childLayout: 'unknown' };
    const entry = SUPPORT.elements.unsupported[tag];
    if (!Object.hasOwn(SUPPORT.elements.unsupported, tag) || entry.svg || tag.startsWith('bake-'))
      return { inText: false, childLayout: 'unknown' };
    const attrs = new Map<string, any>();
    for (const attr of opening.attributes) if (attr.name) attrs.set(attr.name.name, attr);
    const checkpoint = edits.length;
    const manual = (reason: string, instead: string = entry.instead) => {
      edits.length = checkpoint;
      retained.add(opening.name.name);
      flag(node.start, '<' + opening.name.name + '> ' + reason + '. Use ' + instead);
      return { inText: false as boolean | null, childLayout: 'unknown' as ParentLayout };
    };
    if (attrs.has('popover')) return manual('needs an explicit Overlay with positioning and backdrop styles');
    if (tag === 'br' && inText && !opening.attributes.length && opening.selfClosing) {
      replace(node, "<text style={{ whiteSpace: 'pre' }}>{'\\n'}</text>");
      converted++;
      return { inText: true, childLayout: 'unknown' };
    }
    const heading = /^h[1-6]$/.test(tag);
    const block = landmarks.has(tag);
    if (
      (block || heading || tag === 'span' || tag === 'p') &&
      mixedContent(
        node.children,
        (name) => isText(name) || (['span', 'br', 'em', 'strong', 'code'].includes(name) && !block),
      )
    ) {
      manual('mixes text and elements. Group inline content in Text and lay out siblings in View');
      // Converting a nested paragraph to <text> would hide this conflict on the next pass.
      return { inText: null, childLayout: 'unknown' };
    }
    if (opening.attributes.some((attr: any) => attr.type === 'JSXSpreadAttribute'))
      return manual('has spread props that may override the conversion');
    const spanProbe =
      tag === 'span' && !inText ? analyzeElementStyles(node, 'span', 'view', currentCss, parentLayout) : null;
    const spanFlex = !!(
      spanProbe &&
      !spanProbe.uncertain &&
      (spanProbe.display === 'flex' || spanProbe.display === 'inline-flex')
    );
    if (tag === 'span' && !inText && !spanFlex && !scope.spans.has(node) && !flexChildren.has(node)) {
      if (spanProbe?.uncertain) return manual(spanProbe.reason);
      return manual('needs an enclosing Text for inline layout');
    }

    let primitive: string;
    let extra = '';
    const rename = new Map([['data-testid', 'testID']]);
    const type = attrs.get('type')?.value;
    const literalType = (type?.expression ?? type)?.value;
    const nativeInput = octane && opening.name.name === 'input';
    if (block || heading || tag === 'p' || tag === 'span') {
      primitive = block || (tag === 'span' && !inText && (spanFlex || !node.children.length)) ? 'view' : 'text';
      const role = heading ? 'heading' : landmarks.get(tag);
      if (role && !attrs.has('role') && !attrs.has('accessibilityRole')) extra += ' accessibilityRole="' + role + '"';
      if (heading && !attrs.has('aria-level')) extra += ' aria-level={' + tag[1] + '}';
    } else if (inText && ['em', 'strong', 'code'].includes(tag) && !attrs.has('style')) {
      primitive = 'text';
      extra =
        tag === 'strong'
          ? " style={{ fontWeight: 'bold' }}"
          : tag === 'em'
            ? " style={{ fontStyle: 'italic' }}"
            : " style={{ fontFamily: 'monospace' }}";
    } else if (octane && tag === 'label' && !attrs.has('for') && !attrs.has('htmlFor')) {
      const label = labelledControl(node);
      if (!label) return manual('needs an accessible name on the control');
      if (label.name) labels.set(label.control, label.name);
      primitive = 'view';
    } else if (
      ((tag === 'ul' || tag === 'ol') && (scope.markerless(node) || sheet.markerless(node))) ||
      (tag === 'li' && (scope.listItems.has(node) || scope.flex(node) || sheet.flex(node)))
    ) {
      primitive = 'view';
      if (!attrs.has('role') && !attrs.has('accessibilityRole'))
        extra = tag === 'li' ? ' role="listitem"' : ' role="list"';
    } else if (tag === 'img') {
      primitive = 'image';
      rename.set('src', 'source');
      const dimensions: string[] = [];
      for (const key of ['width', 'height']) {
        const attr = attrs.get(key);
        if (!attr) continue;
        const value = (attr.value?.expression ?? attr.value)?.value;
        if (attrs.has('style') || !/^\d+$/.test(String(value))) return manual('needs explicit size and object-fit');
        if (!scope.sizes(node, key) && !sheet.sizes(node, key)) dimensions.push(key + ': ' + Number(value));
      }
      if (attrs.has('width') || attrs.has('height')) {
        if (dimensions.length === 2 && !attrs.has('class') && !attrs.has('className'))
          dimensions.push("objectFit: 'fill'");
        const width = attrs.get('width'),
          height = attrs.get('height');
        replace(width ?? height, dimensions.length ? 'style={{ ' + dimensions.join(', ') + ' }}' : '');
        if (width && height)
          replace({ start: height.start - Number(source[height.start - 1] === ' '), end: height.end }, '');
      }
    } else if (tag === 'button') {
      if (attrs.has('type') && literalType !== 'button') return manual('requires explicit submit or reset behavior');
      primitive = 'pressable';
      rename.set('onClick', 'onPress');
    } else if (octane && tag === 'select') {
      const uncontrolled = slots.has(node) && !attrs.has('value') && !attrs.has('onChange');
      const items = pickerItems(node.children, source);
      const handler = valueHandler(attrs.get('onChange'), 'value');
      if (
        !items ||
        (!uncontrolled && (!attrs.has('value') || !handler)) ||
        /\bPicker\b/.test(source) ||
        [...attrs.keys()].some((key) => !['value', 'onChange', 'aria-label', 'data-testid', 'class'].includes(key))
      )
        return manual('needs a controlled Picker');
      primitive = 'Picker';
      extra = ' appearance="native"';
      rename.set('value', 'selectedValue');
      rename.set('aria-label', 'accessibilityLabel');
      rename.set('onChange', 'onValueChange');
      if (uncontrolled) extra += state(node, 'selectedValue', items[0].node.openingElement.attributes[0].value.value);
      if (handler?.type === 'Identifier') replace(attrs.get('onChange').value, '{' + handler.name + '}');
      pickers.add(node);
      for (const { node: item, text } of items) replace(item, text);
    } else if (nativeInput && literalType === 'range') {
      if (
        [...attrs.keys()].some(
          (key) => !['type', 'min', 'max', 'value', 'step', 'aria-label', 'data-testid', 'disabled'].includes(key),
        )
      )
        return manual('needs a slider value handler');
      primitive = 'slider';
      rename.set('aria-label', 'accessibilityLabel');
      const values = new Map<string, number>([
        ['min', 0],
        ['max', 100],
      ]);
      for (const key of ['min', 'max', 'value', 'step']) {
        const attr = attrs.get(key);
        if (!attr) continue;
        const value = (attr.value?.expression ?? attr.value)?.value;
        if (!['number', 'string'].includes(typeof value) || !String(value).trim() || !Number.isFinite(Number(value)))
          return manual('needs explicit numeric range props');
        values.set(key, Number(value));
      }
      if (!values.has('value')) values.set('value', (values.get('min')! + values.get('max')!) / 2);
      replace(attrs.get('type'), 'appearance="native"');
      for (const [key, value] of values) {
        if (attrs.has(key)) replace(attrs.get(key).value, '{' + value + '}');
        else extra += ' ' + key + '={' + value + '}';
      }
    } else if (
      nativeInput &&
      literalType === 'checkbox' &&
      slots.has(node) &&
      [...attrs.keys()].every((key) => ['type', 'aria-label', 'data-testid', 'class', 'disabled'].includes(key))
    ) {
      primitive = 'switch';
      extra = state(node, 'value', false);
      replace(attrs.get('type'), 'accessibilityRole="checkbox"');
    } else if (tag === 'input' && literalType === 'radio') {
      return manual(
        'type="radio" has no primitive',
        'a Pressable with accessibilityRole="radio" and accessibilityState={{ checked }}, and draw the ring and the dot in it',
      );
    } else if (nativeInput && literalType === 'checkbox' && attrs.has('checked')) {
      if (['formValue', 'role', 'accessibilityRole', 'defaultChecked', 'onInput'].some((key) => attrs.has(key)))
        return manual('needs explicit control state');
      if (attrs.has('onChange')) {
        const handler = valueHandler(attrs.get('onChange'), 'checked');
        if (!handler) return manual('needs an onValueChange handler');
        rename.set('onChange', 'onValueChange');
        if (handler.type === 'Identifier') replace(attrs.get('onChange').value, '{' + handler.name + '}');
      }
      primitive = 'switch';
      replace(attrs.get('type'), 'accessibilityRole="checkbox"');
      rename.set('value', 'formValue');
      rename.set('checked', 'value');
    } else if (
      nativeInput &&
      literalType === 'search' &&
      !attrs.has('accessibilityRole') &&
      !attrs.has('role') &&
      !attrs.has('onSearch')
    ) {
      primitive = 'input';
      extra = ' accessibilityRole="searchbox"';
    } else if (tag === 'input' || tag === 'textarea') {
      if (attrs.has('type') && literalType !== 'text') return manual('needs a control appropriate to its input type');
      if (node.children.some((c: any) => c.type !== 'JSXText' || c.value.trim()))
        return manual('needs an explicit defaultValue');
      if (opening.name.name === 'input' && !attrs.has('type') && !attrs.has('data-testid'))
        return { inText: false, childLayout: 'unknown' };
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

    let styleAnalysis: ElementStyleAnalysis | null = null;
    if (
      opening.name.name === tag &&
      Object.hasOwn(migrationSources, tag) &&
      (primitive === 'view' || primitive === 'pressable' || primitive === 'text' || primitive === 'input')
    ) {
      styleAnalysis = analyzeElementStyles(
        node,
        tag,
        primitive as Primitive,
        currentCss,
        parentLayout,
        typeof literalType === 'string' ? literalType : undefined,
      );
      if (styleAnalysis.uncertain) return manual(styleAnalysis.reason);
      if (primitive === 'view' && block) {
        const hasWritableBlockRule = scope.rules.length > 0 || sheet.rules.length > 0;
        const hazard = blockToFlexColumnHazard(node, styleAnalysis, currentCss, hasWritableBlockRule);
        if (hazard) {
          manual(hazard);
          return {
            inText: hazard.includes('inline children') ? null : false,
            childLayout: 'unknown',
          };
        }
      }
    }

    if (labels.has(node)) extra += ' accessibilityLabel="' + labels.get(node) + '"';
    if (primitive === 'input' && attrs.has('onInput')) {
      const handler = valueHandler(attrs.get('onInput'), 'value');
      if (handler?.type !== 'Identifier' || attrs.has('onChange')) return manual('needs an onChangeText handler');
      rename.set('onInput', 'onChangeText');
      replace(attrs.get('onInput').value, '{' + handler.name + '}');
    }
    for (const [from, to] of rename) {
      if (attrs.has(from) && attrs.has(to) && !rename.has(to)) return manual('has both ' + from + ' and ' + to);
    }
    if (octane && tag === 'img') {
      const src = attrs.get('src')?.value;
      if (typeof src?.value === 'string' && /^\.{1,2}\/[-\w./]+\.(?:png|jpe?g|webp|gif|svg)$/i.test(src.value)) {
        let name = assets.get(src.value);
        if (!name) {
          do name = 'imageSource' + ++assetId;
          while (source.includes(name));
          assets.set(src.value, name);
        }
        replace(src, '{' + name + '}');
      }
    }
    const isFlex =
      scope.flex(node) ||
      sheet.flex(node) ||
      tag === 'label' ||
      (!styleAnalysis?.uncertain && (styleAnalysis?.display === 'flex' || styleAnalysis?.display === 'inline-flex'));
    if (block || heading || tag === 'p' || tag === 'button' || primitive === 'input' || primitive === 'view') {
      if (isFlex) {
        for (const child of node.children) {
          if (child.type === 'JSXIfExpression') {
            for (const branch of [child.consequent, child.alternate])
              for (const item of branch?.body ?? []) flexChildren.add(item);
          } else flexChildren.add(child);
        }
      }
      scope.record(node, tag);
      if (css) sheet.record(node, tag);
    }
    renameTag(node, primitive, extra);
    if (styleAnalysis && !styleAnalysis.uncertain) {
      pendingDefaults.push({ node, tag, analysis: styleAnalysis, scope });
    }
    for (const [from, to] of rename) if (attrs.has(from)) replace(attrs.get(from).name, to);
    if ((tag === 'button' || primitive === 'input') && attrs.has('type')) {
      const { start, end } = attrs.get('type');
      edits.push({ start: source[start - 1] === ' ' ? start - 1 : start, end, text: '' });
    }
    return {
      inText: primitive === 'text',
      childLayout: styleAnalysis && !styleAnalysis.uncertain ? styleAnalysis.childLayout : 'unknown',
    };
  }

  let inSvgText = false;
  function visit(node: any, inText: boolean | null = false, svg = false, parentLayout: ParentLayout = 'unknown') {
    if (!node || typeof node !== 'object') return;
    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression'
    ) {
      const outer = scope;
      const outerCss = currentCss;
      scope = new Appearance(scopedRules(node.body.render), sheet.borderBoxReset);
      currentCss = makeCssContext(scopedCss(node.body.render));
      scopes.push(scope);
      for (const child of Object.values(node)) visit(child, inText, svg, 'unknown');
      scope = outer;
      currentCss = outerCss;
      return;
    }
    if (node.type === 'MemberExpression') {
      const advice = domAdvice(node);
      if (advice) flag(node.start, advice);
    }
    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const name = opening.name.name;
      const tag = tags.get(name);
      const isRnView = rnViews.names.has(name);
      let text: boolean | null = false;
      let childLayout: ParentLayout = 'unknown';
      const beforeEditCount = edits.length;
      const beforePendingCount = pendingDefaults.length;
      const beforeConverted = converted;
      const beforeFlagCount = flags.length;
      let nonFlexBlockConverted = false;
      if (inText === null || (name === 'Svg' && !tag)) {
        if (tag) retained.add(name);
        if (isRnView) rnViews.retained.add(name);
        text = null;
      } else if (tag) {
        // TSRX omits typeArguments from the AST. Lowercase tags cannot carry JSX generics.
        const generic = opening.typeArguments || /^\s*</.test(source.slice(opening.name.end, opening.end));
        if (generic || svg) retained.add(name);
        else {
          if (tag === 'input') {
            const res = rewrite(node, inText, parentLayout, tag);
            childLayout = res.childLayout;
          } else {
            renameTag(node, tag);
            childLayout = parentLayoutForPrimitive(node, tag, currentCss);
          }
          rewritten.add(name);
          text = tag === 'text';
        }
      } else if (isRnView) {
        const generic = opening.typeArguments || /^\s*</.test(source.slice(opening.name.end, opening.end));
        if (generic || svg) {
          rnViews.retained.add(name);
        } else if (opening.attributes.some((attr: any) => attr.type === 'JSXSpreadAttribute')) {
          rnViews.retained.add(name);
          flag(node.start, '<' + name + '> has spread props that may override the conversion. Use View');
        } else {
          const rnAnalysis = analyzeElementStyles(node, 'react-native:View', 'view', currentCss, parentLayout);
          if (rnAnalysis.uncertain) {
            rnViews.retained.add(name);
            flag(node.start, '<' + name + '> ' + rnAnalysis.reason + '. Use View');
          } else {
            renameTag(node, 'view');
            rnRewritten.add(name);
            pendingDefaults.push({ node, tag: 'react-native:View', analysis: rnAnalysis, scope });
            childLayout = rnAnalysis.childLayout;
          }
        }
      } else if (svg) {
        // A <tspan> in a flagged <text> needs no flag of its own.
        const refused = inSvgText ? undefined : svgTextIssue(name);
        if (refused) flag(node.start, refused.message);
      } else if (['view', 'pressable', 'scroll-view'].includes(name)) {
        childLayout = parentLayoutForPrimitive(node, name, currentCss);
      } else {
        const res = rewrite(node, inText, parentLayout);
        text = res.inText;
        childLayout = res.childLayout;
        if (landmarks.has(name)) {
          if (converted > beforeConverted && childLayout === 'stretch-column') {
            const lastPending = pendingDefaults[pendingDefaults.length - 1];
            if (
              lastPending?.node === node &&
              (!lastPending.analysis.display || lastPending.analysis.display === 'block')
            ) {
              nonFlexBlockConverted = true;
            }
          } else if (converted === beforeConverted) {
            childLayout = layoutForUnconvertedParent(node, currentCss);
          }
        }
      }
      visit(opening.attributes, false, svg, parentLayout);
      const childStartEdits = edits.length;
      const childStartPending = pendingDefaults.length;
      const childStartConverted = converted;
      const outerSvgText = inSvgText;
      inSvgText ||= svg && svgTextIssue(name) !== undefined;
      if (!pickers.has(node)) visit(node.children, text, svg || tag === 'svg' || name === 'svg', childLayout);
      inSvgText = outerSvgText;
      // If a non-flex block container converted to a stretching column <view> but a direct inline child
      // stayed unconverted (flagged), revert the container so the <view> does not stretch that child.
      if (nonFlexBlockConverted && flags.length > beforeFlagCount) {
        const hasUnconvertedDirectInline = node.children.some((c: any) => {
          if (c.type !== 'JSXElement' || !isInlineChildElement(c, currentCss)) return false;
          const wasConverted = edits
            .slice(childStartEdits)
            .some((e) => e.start === c.openingElement.name.start && e.end === c.openingElement.name.end);
          return !wasConverted;
        });
        if (hasUnconvertedDirectInline) {
          edits.splice(beforeEditCount, childStartEdits - beforeEditCount);
          pendingDefaults.splice(beforePendingCount, childStartPending - beforePendingCount);
          converted = beforeConverted + (converted - childStartConverted);
          const entry = SUPPORT.elements.unsupported[name];
          flag(
            node.start,
            '<' + name + '> contains an unconverted child that a flex-column View would stretch. Use ' + entry.instead,
          );
        }
      }
      return;
    }
    for (const child of Object.values(node)) visit(child, inText, svg, parentLayout);
  }
  visit(program);
  if (pickers.size || assets.size) {
    const directive = program?.body.find((node: any) => !node.directive);
    const pos = directive?.start ?? 0;
    const imports = Array.from(assets, ([path, name]) => 'import ' + name + " from '" + path + "';");
    if (pickers.size) imports.push("import { Picker } from '@bake-native/octane/ui';");
    edits.push({ start: pos, end: pos, text: imports.join('\n') + '\n' });
  }
  for (const item of pendingDefaults) {
    const covered = new Set([...item.scope.coveredFor(item.node, item.tag), ...sheet.coveredFor(item.node, item.tag)]);
    if (item.tag === 'p' && (item.scope.isParagraphReset(item.node) || sheet.isParagraphReset(item.node))) {
      covered.add('marginTop').add('marginBottom');
    }
    edits.push(...planDefaultStyleEdits(source, item.node, item.analysis, covered));
  }
  for (const scope of scopes) edits.push(...scope.edits());
  for (const name of retained) rewritten.delete(name);
  for (const name of rnViews.retained) rnRewritten.delete(name);
  removeImports(source, declarations, rewritten, edits);
  removeImports(source, rnViews.declarations, rnRewritten, edits);
  if (!edits.length) return { code: source, converted, flags };
  const code = applyEdits(source, edits);
  return css ? { code, converted, flags, css: applyEdits(css, sheet.edits()) } : { code, converted, flags };
}

function applyEdits(source: string, edits: Edit[]) {
  let cursor = 0;
  const chunks: string[] = [];
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    chunks.push(source.slice(cursor, start), text);
    cursor = end;
  }
  return chunks.join('') + source.slice(cursor);
}
