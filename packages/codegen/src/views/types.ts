export const VIEW_SPEC_FORMAT = 1;

export type ViewScalarKind = 'string' | 'number' | 'boolean';
export type ViewScalarType = { kind: 'string' } | { kind: 'number' } | { kind: 'boolean' };
export interface ViewEnumType {
  kind: 'enum';
  name: string;
  cases: string[];
}
export type ViewValueType = ViewScalarType | ViewEnumType;
export interface ViewRecordField {
  name: string;
  type: ViewValueType;
}
export interface ViewRecordType {
  kind: 'record';
  name: string;
  fields: ViewRecordField[];
}
export type ViewDeclaredType = ViewEnumType | ViewRecordType;
export type ViewType = ViewValueType | ViewRecordType;

export interface ViewSize {
  natural: number[] | null;
  reports: boolean;
}

export interface ViewProp {
  name: string;
  type: ViewValueType;
  default: any;
  doc: string;
}

export interface ViewEvent {
  name: string;
  type: string;
  payload: ViewRecordType | null;
  throttleMs: number;
  doc: string;
}

export interface ViewCommandParam {
  name: string;
  type: ViewValueType;
}

export interface ViewCommand {
  name: string;
  parameters: ViewCommandParam[];
  returns: ViewValueType | null;
  doc: string;
}

export interface ViewSpec {
  name: string;
  tag: string;
  element: string | null;
  role: string;
  doc: string;
  size: ViewSize;
  interactive: boolean;
  permissions: string[];
  types: ViewDeclaredType[];
  props: ViewProp[];
  events: ViewEvent[];
  commands: ViewCommand[];
  lines: string[];
  signature: string;
}

export interface ViewMarker {
  name: string;
  natural?: number[];
  reports?: boolean;
  interactive?: boolean;
  events?: string[];
  throttle?: number[];
}

export interface ViewClientOptions {
  source: string;
  web?: string;
  targets?: readonly string[];
}

export interface ViewFilesOptions {
  clientFiles?: (v: ViewSpec, options: ViewClientOptions) => { path: string; text: string }[];
  source?: string;
  web?: string;
  targets?: readonly string[];
}

export interface ViewCatalogEntry {
  name: string;
  tag: string;
  signature: string;
  spec?: ViewSpec;
  file: string;
  id: string;
  targets: string[];
  why: string;
  instead: string;
  build: Record<string, any>;
  source: string;
}

export interface ViewCatalogOptions {
  support: any;
  packageRoot: string;
  readFile: (path: string) => string;
  listDir: (dir: string) => string[];
  exists: (path: string) => boolean;
}

export interface ViewIssue {
  id: string;
  file: string;
  line: number;
  column: number;
  subject: string;
  message: string;
}

/** Box and global attributes the component passes to the box, never to the view (the core's
 *  `bake_document::native_view` reads only `data-bake-props`). A prop may not take these names. */
export const RESERVED_PROPS = [
  'class',
  'className',
  'style',
  'id',
  'hidden',
  'title',
  'role',
  'tabIndex',
  'lang',
  'dir',
  'slot',
  'key',
  'ref',
  'children',
  'testID',
  'width',
  'height',
  'part',
  'is',
  'inert',
  'draggable',
  'contentEditable',
  'nonce',
  'autofocus',
];

/** Events the box routes itself (pointer, keyboard, focus, scroll, layout). */
export const RESERVED_EVENT =
  /^on(Click|DoubleClick|Press|Pointer.*|Mouse.*|Touch.*|Key.*|Focus.*|Blur|Scroll.*|Wheel|Layout|Input|Change|Submit|Context[Mm]enu|Drag.*|Drop|Copy|Cut|Paste|Select.*|Composition.*|Animation.*|Transition.*|GotPointerCapture|LostPointerCapture)$/;

/** Members of HTMLElement a command or prop would shadow on the web element. */
export const ELEMENT_MEMBERS = new Set([
  'focus',
  'blur',
  'click',
  'remove',
  'append',
  'prepend',
  'before',
  'after',
  'replaceWith',
  'replaceChildren',
  'scroll',
  'scrollTo',
  'scrollBy',
  'scrollIntoView',
  'animate',
  'attachShadow',
  'closest',
  'matches',
  'getAttribute',
  'setAttribute',
  'removeAttribute',
  'toggleAttribute',
  'hasAttribute',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'contains',
  'cloneNode',
  'normalize',
  'querySelector',
  'querySelectorAll',
  'getBoundingClientRect',
  'shadowRoot',
  'innerHTML',
  'outerHTML',
  'textContent',
  'innerText',
  'children',
  'parentNode',
  'parentElement',
  'isConnected',
  'dataset',
  'attributes',
  'classList',
  'tagName',
  'nodeName',
  'nodeType',
  'ownerDocument',
  'connectedCallback',
  'disconnectedCallback',
  'attributeChangedCallback',
  'adoptedCallback',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'prototype',
  'node',
  'view',
]);

/** Tags BakeNative's built-in UI elements own. */
export const RESERVED_TAG = /^bake-(container|text|image|header|tabbar|ui(-.*)?)$/;

/** Words a generated language cannot take as a name even escaped (C++, JS), or that Swift and
 *  Kotlin reserve. Rust-only keywords (loop, match, ...) are escaped there (r#loop). */
export const VIEW_KEYWORDS = new Set(
  (
    'as break case catch class const continue default delete do else enum export extends false final finally for ' +
    'fun func function goto if import in init interface is let new null object operator override package private ' +
    'protected protocol public return static struct super switch this throw throws true try typealias typeof val var ' +
    'void volatile when while with yield async await nil inout deinit subscript extension'
  ).split(' '),
);

export const VIEW_SCALARS: readonly ViewScalarKind[] = ['string', 'number', 'boolean'];

export class ViewSpecError extends Error {
  code: string;
  file: string;
  constructor(code: string, file: string, message: string) {
    super(`${file}: ${message}`);
    this.code = code;
    this.file = file;
  }
}

/** `Video` -> `video`, `WebView` -> `web-view`. */
export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

export const viewSnake = (name: string): string => kebab(name).replace(/-/g, '_');
export const upperFirst = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
/** `onTimeUpdate` -> `timeupdate` (the DOM listener type). */
export const eventType = (name: string): string => name.slice(2).toLowerCase();

export const byName = (a: { name: string }, b: { name: string }): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** The canonical TypeScript-ish text of a type (signature lines, messages). */
export function typeText(t: ViewType | null): string {
  if (t === null) return 'void';
  if (t.kind === 'string' || t.kind === 'number' || t.kind === 'boolean') return t.kind;
  if (t.kind === 'enum') return t.cases.map((c) => `'${c}'`).join('|');
  return `{${t.fields.map((f) => `${f.name}:${typeText(f.type)}`).join(';')}}`;
}

/**
 * The view's canonical signature lines (sorted keys, resolved aliases, slots in order): what
 * `requires.views` / `provides.views` hash. Adding, removing, renaming or retyping anything a
 * host decodes by slot changes it.
 */
export function viewLines(v: ViewSpec): string[] {
  const size = v.size.natural ? `natural(${v.size.natural.join(',')})${v.size.reports ? ',reports' : ''}` : 'css';
  const lines = [
    `${v.name}.view:${v.tag}`,
    `${v.name}.size:${size}`,
    ...v.props.map(
      (p, i) =>
        `${v.name}.prop.${i}.${p.name}:${typeText(p.type)}${p.default === undefined ? '' : `=${JSON.stringify(p.default)}`}`,
    ),
    ...v.events.map(
      (e, i) =>
        `${v.name}.event.${i}.${e.name}:${e.payload ? typeText(e.payload) : 'void'}${e.throttleMs ? `@${e.throttleMs}` : ''}`,
    ),
    ...v.commands.map(
      (c) =>
        `${v.name}.command.${c.name}(${c.parameters.map((p) => typeText(p.type)).join(',')})->${typeText(c.returns)}`,
    ),
  ];
  if (v.interactive) lines.push(`${v.name}.interactive:true`);
  if (v.permissions.length) lines.push(`${v.name}.permissions:${v.permissions.join(',')}`);
  return lines;
}

export const viewBanner = (c: string, v: ViewSpec, file: string): string =>
  `${c} Generated by \`bake native view gen\` from ${file} (signature ${v.signature}). Do not edit:\n` +
  `${c} change the spec and generate again. docs/design/native-views.md\n`;

export const viewDoc = (indent: string, text: string): string => (text ? `${indent}/** ${text} */\n` : '');

/** The marker the core reads (`bake_document::native_view::MARKER`). */
export function viewMarker(v: ViewSpec): ViewMarker {
  const m: ViewMarker = { name: v.name };
  if (v.size.natural) m.natural = v.size.natural;
  if (v.size.reports) m.reports = true;
  if (v.interactive) m.interactive = true;
  if (v.events.length) {
    m.events = v.events.map((e) => e.type);
    if (v.events.some((e) => e.throttleMs)) m.throttle = v.events.map((e) => e.throttleMs);
  }
  return m;
}

export const rsIdent = (n: string): string =>
  viewSnake(n).replace(
    /^(type|loop|move|ref|self|match|mod|use|fn|impl|trait|struct|enum|const|static|crate|super|where|async|await|dyn|box|in|as|break|continue|else|false|true|for|if|let|mut|pub|return|unsafe|while|extern)$/,
    'r#$1',
  );

export const rsCase = (c: string): string => c.split('-').map(upperFirst).join('');

export const cppType = (t: ViewValueType | null): string =>
  t === null
    ? 'void'
    : t.kind === 'string'
      ? 'std::string'
      : t.kind === 'number'
        ? 'double'
        : t.kind === 'boolean'
          ? 'bool'
          : t.name;

/** A command argument across the C ABI between the Rust-host glue (C++) and Rust. */
export function abiArg(p: ViewCommandParam): { cpp: string; call: string; rs: string; arg: string } {
  const n = rsIdent(p.name).replace(/^r#/, '');
  if (p.type.kind === 'string') {
    return {
      cpp: `const char *${n}, size_t ${n}_len`,
      call: `${p.name}.data(), ${p.name}.size()`,
      rs: `${n}: *const u8, ${n}_len: usize`,
      arg: `ViewArg::Text(String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(${n}, ${n}_len) }).into_owned())`,
    };
  }
  if (p.type.kind === 'number')
    return { cpp: `double ${n}`, call: p.name, rs: `${n}: f64`, arg: `ViewArg::Number(${n})` };
  if (p.type.kind === 'boolean')
    return { cpp: `bool ${n}`, call: p.name, rs: `${n}: bool`, arg: `ViewArg::Bool(${n})` };
  return {
    cpp: `int32_t ${n}`,
    call: `static_cast<int32_t>(${p.name})`,
    rs: `${n}: i32`,
    arg: `ViewArg::Number(${n} as f64)`,
  };
}
