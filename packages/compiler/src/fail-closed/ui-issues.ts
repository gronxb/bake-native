// Source-level fail-closed checks for @bake-native/octane/ui, SwiftUI, and removed host.emit.
import { parseSync } from '@tsrx/oxc/parser';
import { unusedPropIssue } from '@bake-native/core/host';
import { lit, unwrapExpr } from './ast-utils.ts';
import { bindings } from './source-bindings.ts';

/** Source with comments blanked (same length, newlines kept); strings and templates untouched. */
function blankComments(text: string): string {
  let out = '',
    i = 0;
  while (i < text.length) {
    const c = text[i],
      d = text[i + 1];
    if (c === '/' && d === '/') {
      const e = text.indexOf('\n', i);
      const j = e < 0 ? text.length : e;
      out += ' '.repeat(j - i);
      i = j;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = text.indexOf('*/', i + 2);
      const j = e < 0 ? text.length : e + 2;
      out += text.slice(i, j).replace(/[^\n]/g, ' ');
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const j = stringEnd(text, i);
      out += text.slice(i, j);
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Index just past the string literal (or template) that starts at `i`. */
function stringEnd(text: string, i: number): number {
  const q = text[i];
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') {
      j++;
      continue;
    }
    if (text[j] === q) return j + 1;
    if (q !== '`' && text[j] === '\n') return j;
  }
  return text.length;
}

/** Index just past the `{ … }` that starts at `i` (strings skipped, nesting counted). */
function braceEnd(text: string, i: number): number {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === '"' || c === "'" || c === '`') {
      j = stringEnd(text, j) - 1;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return text.length;
}

/**
 * The `style` of an @bake-native/octane/ui component on iOS (a Host's tree is SwiftUI there): an
 * object literal whose keys SwiftUI draws (`scope.UI_SWIFT_STYLE_KEYS`), lengths in px. `raw` is
 * the attribute's `{…}` source. Returns [{ key, what, instead }].
 */
function swiftStyleIssues(raw: string | null, scope: any): { key: string; what: string; instead: string }[] {
  const out: { key: string; what: string; instead: string }[] = [];
  const obj = raw && /^\{\s*\{([\s\S]*)\}\s*\}$/.exec(raw);
  if (!obj) {
    out.push({
      key: 'style',
      what: 'that is not an object literal',
      instead: 'write the style object in place (`style={{ padding: 16 }}`) so its keys can be checked',
    });
    return out;
  }
  const parts: string[] = [];
  let depth = 0,
    from = 0,
    quote: string | null = null;
  const body = obj[1];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(body.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(body.slice(from));
  const LENGTHS = new Set<string>(
    scope.UI_SWIFT_STYLE_KEYS.filter((k: string) => /padding|width|height|radius/i.test(k)),
  );
  for (const part of parts.map((p) => p.trim()).filter(Boolean)) {
    if (part.startsWith('...')) {
      out.push({ key: 'spread', what: 'with a spread', instead: 'list the keys one by one' });
      continue;
    }
    const kv = /^(?:([A-Za-z_$][\w$]*)|(['"])([^'"]*)\2)\s*:\s*([\s\S]*)$/.exec(part);
    const key = kv ? (kv[1] ?? kv[3]) : part.split(/[\s:(]/)[0];
    if (!kv || !scope.UI_SWIFT_STYLE_KEYS.includes(key)) {
      out.push({
        key,
        what: `key \`${key}\``,
        instead: 'a prop of the component (`textStyle`, `spacing`, `alignment`), or plain elements outside the Host',
      });
      continue;
    }
    const v = kv[4].trim();
    const str = /^(['"])([^'"]*)\1$/.exec(v);
    if (LENGTHS.has(key) && str) {
      const ok =
        str[2]
          .trim()
          .split(/\s+/)
          .every((x) => /^-?\d+(\.\d+)?(px)?$/.test(x)) &&
        (key === 'padding' ? str[2].trim().split(/\s+/).length <= 4 : !/\s/.test(str[2].trim()));
      if (!ok) out.push({ key, what: `\`${key}: '${str[2]}'\``, instead: "a length in px (a number, or '16px')" });
    }
  }
  return out;
}

/** A class on a control of /ui that the root of the package (`root`) exports too: SwiftUI draws no CSS class. */
export function swiftClassMessage(name: string, prop: string, target: string, root: string): string {
  return `\`${prop}\` on \`<${name}>\` does nothing on ${target}: inside a Host, SwiftUI draws ${root}/ui. Instead: \`style\`, or \`${name}\` from the root of the package (${root}) outside a Host`;
}

/** The names of a tag, `['Bake', 'Slider']` for `<Bake.Slider>`, or undefined for a computed one. */
function tagParts(name: any): string[] | undefined {
  if (name?.type === 'JSXIdentifier') return [name.name];
  const object = name?.type === 'JSXMemberExpression' ? tagParts(name.object) : undefined;
  return object && [...object, name.property.name];
}

/**
 * The opening tags in `text` whose first name is in `names`, in source order. From the parser: only it can tell
 * a tag from the same characters in a string, or an apostrophe in the text of an element from a quote.
 * Lowercase tags inside an `<svg>` are SVG's own. A module that does not parse has none: its build fails anyway.
 */
function openingTags(text: string, names: Set<string>, tsrx: boolean) {
  const out: any[] = [];
  if (![...text.matchAll(/<([A-Za-z_$][\w$]*)/g)].some((m) => names.has(m[1]))) return;
  const parsed = tsrx ? parseSync('module.tsrx', text, { lang: 'tsrx' }) : parseSync('module.tsx', text);
  if (parsed.errors?.length) return;
  const visit = (node: any, inSvg: boolean): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, inSvg);
      return;
    }
    if (node.type === 'JSXElement') {
      const parts = tagParts(node.openingElement.name);
      if (parts && names.has(parts[0]) && !(inSvg && /^[a-z]/.test(parts[0]))) out.push(node.openingElement);
      inSvg ||= parts?.length === 1 && parts[0] === 'svg';
    }
    for (const key in node) if (key !== 'parent') visit(node[key], inSvg);
  };
  visit(parsed.program, false);
  return { program: parsed.program, tags: out.sort((a, b) => a.start - b.start) };
}

type UiIssue = { id: string; subject: string; index: number; message: string; severity?: 'warning' };

/**
 * @bake-native/octane/ui v0.1 fail closed (every target): an import of something @bake-native/octane/ui does not
 * have, and on its components a prop it does not take, a literal value it does not know, or a
 * spread (its keys cannot be checked). Reads the module source: `scope` is ui-scope.
 * A control of the root of the package (`UI_ROOT`) takes its own props there, and any CSS and spreads, as the
 * other primitives of the root do. In a .tsrx module (`tsrx`) a lowercase tag such as `<slider>` is that control.
 * Returns [{ id, subject, message, index }] (`index`: offset in `text`).
 */
export function uiIssues(
  text: string,
  scope: any,
  target = 'web',
  tsrx = false,
): UiIssue[] {
  const code = blankComments(text);
  const out: UiIssue[] = [];
  const add = (id: string, subject: string, index: number, message: string): void => {
    out.push({ id, subject, index, message: `${message} (${id}).` });
  };
  const later = (name: string | undefined, table: Record<string, string>): string =>
    name && table[name] ? `. Instead: ${table[name]}` : '';
  const named = new Map<string, string>();
  const spaces = new Set<string>();
  const rootNames = new Set<string>(); // local names that come from the root of the package
  if (tsrx)
    for (const [name, { tag }] of Object.entries<{ tag: string }>(scope.UI_ROOT)) {
      named.set(tag, name);
      rootNames.add(tag);
    }
  for (const m of code.matchAll(/\bimport\s+(?!type\b)([^'";]*?)\s*from\s*(['"])@bake-native\/octane\2/g)) {
    const star = /\*\s*as\s+([\w$]+)/.exec(m[1]);
    if (star) rootNames.add(star[1]);
    for (const part of /\{([^}]*)\}/.exec(m[1])?.[1].split(',') ?? []) {
      const [, name, local = name] = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part) ?? [];
      if (!name || !scope.UI_ROOT[name]) continue;
      named.set(local, name);
      rootNames.add(local);
    }
  }
  for (const m of code.matchAll(/\bimport\s+(?!type\b)([^'";]*?)\s*from\s*(['"])@bake-native\/octane\/ui\2/g)) {
    const clause = m[1];
    const base = m.index + m[0].indexOf(clause);
    const star = /\*\s*as\s+([\w$]+)/.exec(clause);
    if (star) spaces.add(star[1]);
    const def = /^([\w$]+)\s*(,|$)/.exec(clause);
    if (def)
      add(
        'ui-component',
        'default',
        base,
        '@bake-native/octane/ui has no default export: import its components by name',
      );
    const braces = /\{([^}]*)\}/.exec(clause);
    if (!braces) continue;
    let at = base + braces.index + 1;
    for (const part of braces[1].split(',')) {
      const spec = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      const index = at + (part.length - part.trimStart().length);
      at += part.length + 1;
      if (!spec || /^\s*type\s/.test(part)) continue;
      const [, name, local] = spec;
      named.set(local ?? name, name);
      const known = scope.UI_COMPONENTS[name] || scope.UI_EXPORTS.includes(name) || name === 'PickerItem';
      if (!known)
        add(
          'ui-component',
          name,
          index,
          `\`${name}\` is not in @bake-native/octane/ui yet${later(name, scope.UI_LATER)}`,
        );
    }
  }
  out.push(...swiftUiIssues(text, scope, code).issues);
  if (!named.size && !spaces.size && !rootNames.size) return out;
  const parsed = openingTags(text, new Set([...named.keys(), ...spaces, ...rootNames]), tsrx);
  if (!parsed) return out;
  let locals: ReturnType<typeof bindings>;
  for (const opening of parsed.tags) {
    const parts = tagParts(opening.name)!;
    const root = rootNames.has(parts[0]);
    let comp: string;
    if (spaces.has(parts[0]) && parts.length > 1) comp = parts.slice(1).join('.');
    else if (root && scope.UI_ROOT[parts[1]]) comp = parts[1];
    else if (named.has(parts[0])) comp = [named.get(parts[0]), ...parts.slice(1)].join('.');
    else continue;
    if (comp === 'PickerItem') comp = 'Picker.Item';
    const entry = (root ? scope.UI_ROOT : scope.UI_COMPONENTS)[comp];
    if (!entry) {
      if (!scope.UI_EXPORTS.includes(comp))
        add(
          'ui-component',
          comp,
          opening.start,
          `\`<${comp}>\` is not in @bake-native/octane/ui yet${later(comp.split('.').pop(), scope.UI_LATER)}`,
        );
      continue;
    }
    for (const attr of opening.attributes) {
      const at = attr.start;
      if (attr.type === 'JSXSpreadAttribute') {
        if (!root)
          add(
            'ui-spread',
            'spread',
            at,
            `a spread of props onto \`<${comp}>\`: its keys are not known at build time, so they cannot be checked. Instead: pass the props one by one`,
          );
        continue;
      }
      if (attr.type !== 'JSXAttribute') continue;
      const name = text.slice(attr.name.start, attr.name.end);
      const literal = attr.value?.type === 'JSXExpressionContainer' ? attr.value.expression : attr.value;
      const value = typeof literal?.value === 'string' ? literal.value : null;
      const raw = literal === attr.value ? null : blankComments(text.slice(attr.value.start, attr.value.end));
      if (name === 'key' || name === 'ref') continue;
      const swift = !root && comp !== 'Host' && scope.SWIFT_UI_TARGETS.includes(target);
      if (swift && name === 'style') {
        for (const f of swiftStyleIssues(raw, scope))
          add(
            'ui-style',
            f.key,
            at,
            `\`style\` ${f.what} on \`<${comp}>\` is not drawn on ${target}: inside a Host, SwiftUI draws @bake-native/octane/ui and takes ${scope.UI_SWIFT_STYLE_KEYS.join(', ')} (lengths in px). Instead: ${f.instead}`,
          );
      }
      if (swift && scope.UI_ROOT[comp] && entry.props.includes(name) && /^class(?:Name)?$/.test(name))
        add('ui-style', name, at, swiftClassMessage(comp, name, target, '@bake-native/octane'));
      if (root && ((entry.attributes && /^(?:aria|data)-/.test(name)) || unusedPropIssue(comp, name))) continue;
      if (!entry.props.includes(name)) {
        // Not every component has an accessibilityLabel to send an aria-label to.
        const hinted = name !== 'aria-label' || entry.props.includes('accessibilityLabel');
        add(
          'ui-prop',
          name,
          at,
          `${root ? `\`<${comp}>\` has no prop \`${name}\`` : `the prop \`${name}\` of \`<${comp}>\` is not in @bake-native/octane/ui yet`}${(hinted && later(name, scope.UI_PROPS_LATER)) || `. Instead: one of ${entry.props.join(', ')}`}`,
        );
        continue;
      }
      if (
        target !== 'web' &&
        name === 'appearance' &&
        (comp === 'Picker' || comp === 'Slider') &&
        lit(unwrapExpr(literal)) === 'native'
      ) {
        // Strings can look like imports, and a local binding can shadow a control.
        if (parts.length !== 1 || parts[0] !== 'slider') {
          const origin = (locals ??= bindings(parsed.program)).at(opening).imports.get(parts[0]);
          const from = root ? '@bake-native/octane' : '@bake-native/octane/ui';
          if (origin?.module !== from || origin.defaultImport || origin.name !== (parts.length === 1 ? comp : '*')) continue;
        }
        out.push({
          id: 'ui-web-appearance',
          severity: 'warning',
          subject: name,
          index: at,
          message: `\`appearance="native"\` on \`<${comp}>\` selects a browser control on the web only. Remove this prop on ${target}, where it has no effect.`,
        });
      }
      const values = entry.values?.[name];
      if (values && value !== null && !values.includes(value)) {
        add(
          'ui-prop-value',
          name,
          at,
          `\`${name}="${value}"\` on \`<${comp}>\` is not supported: @bake-native/octane/ui takes ${values.map((v: string) => `'${v}'`).join(', ')}`,
        );
      }
    }
  }
  return out;
}

/**
 * @bake-native/octane/ui/swift-ui in one module source: the import sites and unsupported props.
 */
export function swiftUiIssues(
  text: string,
  scope: any,
  code = blankComments(text),
): {
  imports: { index: number; module: string }[];
  issues: { id: string; subject: string; message: string; index: number }[];
} {
  const imports: { index: number; module: string }[] = [],
    issues: { id: string; subject: string; message: string; index: number }[] = [];
  const named = new Map<string, string>();
  const spaces = new Set<string>();
  const mods = scope.SWIFT_UI_MODULES.map((m: string) => m.replace(/[/.]/g, '\\$&')).join('|');
  for (const m of code.matchAll(
    new RegExp(String.raw`\bimport\s+(?!type\b)([^'";]*?)\s*from\s*(['"])(${mods})\2`, 'g'),
  )) {
    imports.push({ index: m.index, module: m[3] });
    const star = /\*\s*as\s+([\w$]+)/.exec(m[1]);
    if (star) spaces.add(star[1]);
    const braces = /\{([^}]*)\}/.exec(m[1]);
    for (const part of braces ? braces[1].split(',') : []) {
      const spec = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (spec) named.set(spec[2] ?? spec[1], spec[1]);
    }
  }
  if (imports.length) issues.push(...menuLabelIssues(code, named, spaces));
  const later = scope.SWIFT_UI_PROPS_LATER ?? {};
  if (!imports.length || !Object.keys(later).length) return { imports, issues };
  for (const m of code.matchAll(/<([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)(?=[\s/>])/g)) {
    const parts = m[1].split('.');
    const comp =
      spaces.has(parts[0]) && parts.length > 1 ? parts[1] : parts.length === 1 ? named.get(parts[0]) : undefined;
    const props = comp && later[comp];
    if (!props) continue;
    const opening = code.slice(m.index, tagEnd(code, m.index + m[0].length));
    for (const [name, instead] of Object.entries(props)) {
      const a = new RegExp(String.raw`(^|\s)${name}(?=[\s=/>]|$)`).exec(opening);
      if (!a) continue;
      const id = 'ui-swift-ui-prop';
      issues.push({
        id,
        subject: name,
        index: m.index + a.index + a[1].length,
        message: `the prop \`${name}\` of \`<${comp}>\` (@bake-native/octane/ui/swift-ui) is not drawn on iOS. Instead: ${instead} (${id}).`,
      });
    }
  }
  return { imports, issues };
}

/** What a SwiftUI `Menu` with a `<Menu.Label>` must keep to, in every renderer: a message for each prop. */
export const MENU_WITH_LABEL = {
  label:
    'A <Menu> with a <Menu.Label> needs a label that is not empty: a screen reader reads it as the name of the menu, and SwiftUI takes no name from the views in the <Menu.Label>. Write what the menu is for, such as <Menu label="Chat options">',
  systemImage:
    'A <Menu> with a <Menu.Label> shows only that label, so its systemImage would not be seen. Put an Image with systemName in the <Menu.Label>, or remove one of the two',
};

/** `<Menu>`s that have a `<Menu.Label>` and break `MENU_WITH_LABEL`. A label belongs to the innermost open menu. */
function menuLabelIssues(code: string, named: Map<string, string>, spaces: Set<string>) {
  const issues: { id: string; subject: string; message: string; index: number }[] = [];
  const id = 'ui-swift-ui-prop';
  const open: { subject: keyof typeof MENU_WITH_LABEL; index: number }[][] = [];
  for (const m of code.matchAll(/<(\/?)([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,2})(?=[\s/>])/g)) {
    const [first, ...rest] = m[2].split('.');
    const component = (spaces.has(first) ? rest : [named.get(first), ...rest]).join('.');
    if (component === 'Menu' && m[1]) open.pop();
    else if (component === 'Menu') {
      const from = m.index + m[0].length;
      if (code[tagEnd(code, from) - 1] === '/') continue;
      const props = tagProps(code, from);
      const wrong: (typeof open)[number] = [];
      const symbol = props.get('systemImage');
      if (symbol) wrong.push({ subject: 'systemImage', index: symbol.index });
      // The build cannot see what a spread brings.
      const name = props.get('label');
      if (name ? isEmptyText(name.value) : !props.has('...')) {
        wrong.push({ subject: 'label', index: name?.index ?? m.index });
      }
      open.push(wrong);
    } else if (!m[1] && (component === 'Menu.Label' || component === 'MenuLabel')) {
      for (const { subject, index } of open.at(-1)?.splice(0) ?? []) {
        issues.push({ id, subject, index, message: `${MENU_WITH_LABEL[subject]} (${id}).` });
      }
    }
  }
  return issues;
}

/** Whether the source of a prop's value, without its outer braces, is written as no text at all. */
function isEmptyText(value: string): boolean {
  return /^(?:(["'`])\s*\1|undefined|null|true|false|)$/.test(value.trim());
}

/** The props of an opening tag by name, with the source of each value. A spread is named `...`. */
function tagProps(code: string, from: number): Map<string, { index: number; value: string }> {
  const props = new Map<string, { index: number; value: string }>();
  const end = tagEnd(code, from);
  const name = /[A-Za-z_$][\w$:-]*/y;
  for (let at = from; at < end; at++) {
    if (code[at] === '{') {
      // `{...rest}`, or `{label}` for `label={label}`.
      const stop = braceEnd(code, at);
      const value = code.slice(at + 1, stop - 1).trim();
      props.set(value.startsWith('...') ? '...' : value, { index: at, value });
      at = stop - 1;
      continue;
    }
    name.lastIndex = at;
    const found = name.exec(code)?.[0];
    if (!found) continue;
    const index = at;
    at += found.length;
    const equals = /\s*=\s*/y;
    equals.lastIndex = at;
    const sign = equals.exec(code);
    if (!sign) {
      props.set(found, { index, value: 'true' });
      at--;
      continue;
    }
    at += sign[0].length;
    const braced = code[at] === '{';
    const stop = braced ? braceEnd(code, at) : stringEnd(code, at);
    props.set(found, { index, value: braced ? code.slice(at + 1, stop - 1) : code.slice(at, stop) });
    at = stop - 1;
  }
  return props;
}

/** The index of the `>` that ends the opening tag, from a place behind its name. */
function tagEnd(code: string, from: number): number {
  let end = from;
  for (; end < code.length && code[end] !== '>'; end++) {
    if (code[end] === '{') end = braceEnd(code, end) - 1;
    else if (code[end] === '"' || code[end] === "'") end = stringEnd(code, end) - 1;
  }
  return end;
}

/** The ui-swift-ui-target message: a component of @bake-native/octane/ui/swift-ui rendered on `target`. */
export function swiftUiTargetMessage(module: string, target: string, scope: any, component?: string): string {
  const id = 'ui-swift-ui-target';
  const what = component ? `\`<${component}>\` of \`${module}\`` : `\`${module}\``;
  return `${what} is not supported on ${target}: SwiftUI components are drawn only on ${scope.SWIFT_UI_TARGETS.join(' and ')} (the web gets HTML approximations), so on ${target} they would draw nothing. Instead: ${scope.SWIFT_UI_INSTEAD} (${id}).`;
}

/**
 * `host.emit(...)` in app source text: removed (JS -> native goes through a native module the
 * screen registers, docs/design/native-module-registry.md). [{ id: 'host-emit', message, line, column }].
 */
export function hostEmitIssues(text: string): { id: string; line: number; column: number; message: string }[] {
  if (!text.includes('emit')) return [];
  const out: { id: string; line: number; column: number; message: string }[] = [];
  const src = blankComments(text);
  let code = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const j = stringEnd(src, i);
      const seg = src.slice(i, j);
      code += seg.includes('\n') ? seg.replace(/[^\n]/g, ' ') : ' '.repeat(j - i);
      i = j;
      continue;
    }
    const nextQuote = (() => {
      const dq = src.indexOf('"', i);
      const sq = src.indexOf("'", i);
      if (dq < 0) return sq;
      if (sq < 0) return dq;
      return dq < sq ? dq : sq;
    })();
    if (nextQuote < 0) {
      code += src.slice(i);
      break;
    }
    code += src.slice(i, nextQuote);
    i = nextQuote;
  }
  code.split('\n').forEach((line, lineIdx) => {
    for (const m of line.matchAll(/(?<![\w$.])host\??\.emit\b/g)) {
      out.push({
        id: 'host-emit',
        line: lineIdx + 1,
        column: m.index + 1,
        message:
          'host.emit was removed: call a native module the screen registers instead (native.<Module>.<function>(...), registered with BakeNativeView(modules: [...]) / bakeNativeView.modules.register(...)); see guides/native-modules',
      });
    }
  });
  return out;
}
