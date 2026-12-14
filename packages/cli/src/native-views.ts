// Native views from one spec (docs/design/native-views.md). A view is declared once in
// `<Name>.view.json`; this module validates the spec and generates, deterministically:
//
//   <Name>.js or .tsrx       the React or Octane component (`bake-<name>` on native, the custom element on web)
//   <Name>.d.ts              its props, ref and payload types
//   <Name>ElementBase.js     the web custom element base (typed properties, CustomEvents, Promise commands)
//   <Name>ViewSpec.swift     iOS / macOS base (typed setters, emitters, commands; Swift <-> C++ interop, no ObjC)
//   <Name>ViewSpec.kt        Android base (typed setters, emitters, commands; kolibri JNI peers)
//   <snake>_view_spec.rs     Windows base (a trait + typed decode / emit; bake_runtime::native_views)
//   <Name>ViewJSI.h          the commands as JSI host functions (C++), calling the platform base
//
// The spec is the only source: props, events and commands get slot numbers (name order) that
// the core and the generated host code use instead of names, and its canonical signature lines
// (`viewLines`) are hashed into the bundle's `requires.views` and the package's `provides.views`
// (compat.ts). The same file format (`format`, `kind`) is meant for native module specs later.
//
// Errors are fail-closed and carry a code: `view-spec` (malformed), `view-spec-reserved` (a name
// the box, the DOM or the element already owns).

import { viewSpecJson } from './native-view-ts.ts';
import { fnv1a64 } from '@bake-native/compiler';
import { swiftBakeNativeImports } from './native-specs.ts';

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

/** A view spec file's text, either format: `<Name>.native.ts` (TypeScript, native-view-ts.ts) or
 *  `<Name>.view.json`. Parsed and checked by parseViewSpec. */
export function readViewSpec(text: string, file: string): ViewSpec {
  return file.endsWith('.ts') ? parseViewSpec(viewSpecJson(text, file), file) : parseViewSpec(JSON.parse(text), file);
}

/** A file name that holds a view spec (in native/views/: `.native.ts` or `.view.json`). */
export const isViewSpecFile = (f: string): boolean => f.endsWith('.view.json') || f.endsWith('.native.ts');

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
const RESERVED_EVENT =
  /^on(Click|DoubleClick|Press|Pointer.*|Mouse.*|Touch.*|Key.*|Focus.*|Blur|Scroll.*|Wheel|Layout|Input|Change|Submit|Context[Mm]enu|Drag.*|Drop|Copy|Cut|Paste|Select.*|Composition.*|Animation.*|Transition.*|GotPointerCapture|LostPointerCapture)$/;
/** Members of HTMLElement a command or prop would shadow on the web element. */
const ELEMENT_MEMBERS = new Set([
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
const RESERVED_TAG = /^bake-(container|text|image|header|tabbar|ui(-.*)?)$/;
/** Words no generated language may use as an identifier as is. */
/** Words a generated language cannot take as a name even escaped (C++, JS), or that Swift and
 *  Kotlin reserve. Rust-only keywords (loop, match, ...) are escaped there (r#loop). */
const KEYWORDS = new Set(
  (
    'as break case catch class const continue default delete do else enum export extends false final finally for ' +
    'fun func function goto if import in init interface is let new null object operator override package private ' +
    'protected protocol public return static struct super switch this throw throws true try typealias typeof val var ' +
    'void volatile when while with yield async await nil inout deinit subscript extension'
  ).split(' '),
);

const SCALARS: readonly ViewScalarKind[] = ['string', 'number', 'boolean'];
const isScalar = (t: string): t is ViewScalarKind => (SCALARS as readonly string[]).includes(t);

export class ViewSpecError extends Error {
  code: string;
  file: string;
  constructor(code: string, file: string, message: string) {
    super(`${file}: ${message}`);
    this.code = code;
    this.file = file;
  }
}

// ---------------------------------------------------------------- names

/** `Video` -> `video`, `WebView` -> `web-view`. */
export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}
const snake = (name: string): string => kebab(name).replace(/-/g, '_');
const upperFirst = (s: string): string => s[0].toUpperCase() + s.slice(1);
/** `onTimeUpdate` -> `timeupdate` (the DOM listener type). */
export const eventType = (name: string): string => name.slice(2).toLowerCase();

// ---------------------------------------------------------------- parse + validate

const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Parses and validates a view spec (the JSON object of a `<Name>.view.json`). Returns the
 * normalized view: { name, tag, role, size, props, events, commands, types, lines, signature }
 * with props / events / commands / record fields sorted by name (their slot order). Throws
 * ViewSpecError naming the first problem.
 */
export function parseViewSpec(json: any, file = '<spec>'): ViewSpec {
  function fail(message: string, code = 'view-spec'): never {
    throw new ViewSpecError(code, file, message);
  }
  const keys = (o: Record<string, any>, allowed: readonly string[], where: string) => {
    for (const k of Object.keys(o))
      if (!allowed.includes(k)) fail(`${where}: unknown key "${k}" (allowed: ${allowed.join(', ')})`);
  };
  if (!isObj(json)) fail('a view spec is a JSON object');
  keys(
    json,
    [
      '$schema',
      'format',
      'kind',
      'name',
      'element',
      'doc',
      'role',
      'size',
      'interactive',
      'permissions',
      'types',
      'props',
      'events',
      'commands',
    ],
    'spec',
  );
  if (json.format !== VIEW_SPEC_FORMAT) fail(`"format" must be ${VIEW_SPEC_FORMAT}`);
  if (json.kind !== 'view') fail('"kind" must be "view"');
  const name = json.name;
  if (typeof name !== 'string' || !/^[A-Z][A-Za-z0-9]*$/.test(name))
    fail('"name" must be UpperCamelCase (Video, MapView)');
  // `element`: the built-in element the core renders with this view (`<video>`, bake_document::media).
  // Internal to @bake-native/core: no JS component is generated, the element is the API.
  const element = json.element;
  if (element !== undefined && (typeof element !== 'string' || !/^[a-z]+$/.test(element)))
    fail('"element" must be a lowercase HTML tag (video)');
  const tag = element ?? `bake-${kebab(name)}`;
  if (!element && RESERVED_TAG.test(tag))
    fail(
      `"name" ${name} would be element <${tag}>, which BakeNative already uses. Choose a different view name`,
      'view-spec-reserved',
    );
  const role = json.role ?? 'group';
  if (typeof role !== 'string' || !/^[a-z]+$/.test(role)) fail('"role" must be an ARIA role (default "group")');

  // size
  let size: ViewSize;
  if (json.size === 'css') size = { natural: null, reports: false };
  else if (isObj(json.size)) {
    keys(json.size, ['natural', 'reports'], 'size');
    const n = json.size.natural;
    if (
      !Array.isArray(n) ||
      n.length !== 2 ||
      !n.every((x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0)
    ) {
      fail('size.natural must be [width, height] in CSS px');
    }
    if (json.size.reports !== undefined && typeof json.size.reports !== 'boolean')
      fail('size.reports must be a boolean');
    size = { natural: [...n], reports: json.size.reports === true };
  } else fail('"size" must be "css" or { "natural": [w, h], "reports"?: boolean }');

  // interactive
  if (json.interactive !== undefined && typeof json.interactive !== 'boolean') fail('"interactive" must be a boolean');
  const interactive = json.interactive === true;

  // permissions
  let permissions: string[] = [];
  if (json.permissions !== undefined) {
    if (!Array.isArray(json.permissions)) fail('"permissions" must be an array of permission names');
    const normalized: string[] = [];
    for (const p of json.permissions) {
      if (typeof p !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(p))
        fail(`permissions: "${String(p)}" must be a lowercase permission identifier (e.g. "camera", "location")`);
      normalized.push(p);
    }
    permissions = [...new Set(normalized)].sort();
  }

  // types
  const types = new Map<string, ViewDeclaredType>();
  const rawTypes = json.types ?? {};
  if (!isObj(rawTypes)) fail('"types" must be an object of name -> TypeScript type');
  for (const [alias, text] of Object.entries(rawTypes)) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(alias)) fail(`types: "${alias}" must be UpperCamelCase`);
    if (typeof text !== 'string') fail(`types.${alias} must be a TypeScript type string`);
  }
  const enumOf = (alias: string, text: string): ViewEnumType | null => {
    const parts = text.split('|').map((s) => s.trim());
    const cases = parts.map((p) => /^'([a-z][A-Za-z0-9-]*)'$/.exec(p)?.[1]);
    if (cases.some((c) => c === undefined)) return null;
    const resolved = cases as string[];
    if (new Set(resolved).size !== resolved.length) fail(`types.${alias}: a case appears twice`);
    return { kind: 'enum', name: alias, cases: resolved };
  };
  for (const [alias, text] of Object.entries<string>(rawTypes)) {
    const t = text.trim();
    const e = enumOf(alias, t);
    if (e) {
      types.set(alias, e);
      continue;
    }
    if (!t.startsWith('{'))
      fail(`types.${alias}: use a string-literal union ('a' | 'b') or a record ({ x: number; y: string })`);
  }
  const scalarOrEnum = (t: string, where: string): ViewValueType => {
    if (isScalar(t)) return { kind: t } as ViewScalarType;
    const e = types.get(t);
    if (e?.kind === 'enum') return e;
    fail(
      `${where}: type "${t}" is not string, number, boolean or an enum of "types" (v1 views take no records, arrays or unknown here)`,
    );
  };
  for (const [alias, text] of Object.entries<string>(rawTypes)) {
    const t = text.trim();
    if (!t.startsWith('{')) continue;
    if (!t.endsWith('}')) fail(`types.${alias}: unbalanced braces`);
    const body = t.slice(1, -1).trim();
    const fields: ViewRecordField[] = body
      ? body
          .split(/[;,]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((f) => {
            const m = /^([a-z][A-Za-z0-9]*)\s*:\s*([A-Za-z]+)$/.exec(f);
            if (!m)
              fail(`types.${alias}: cannot read field "${f}" (name: type; optional and nested fields are not in v1)`);
            checkIdent(m[1], `types.${alias}.${m[1]}`);
            return { name: m[1], type: scalarOrEnum(m[2], `types.${alias}.${m[1]}`) };
          })
      : [];
    if (new Set(fields.map((f) => f.name)).size !== fields.length) fail(`types.${alias}: a field appears twice`);
    types.set(alias, { kind: 'record', name: alias, fields: fields.sort(byName) });
  }
  function checkIdent(n: string, where: string) {
    if (KEYWORDS.has(n)) fail(`${where}: "${n}" is a keyword in a generated language`, 'view-spec-reserved');
  }

  // props
  const rawProps = json.props ?? {};
  if (!isObj(rawProps)) fail('"props" must be an object');
  const props: ViewProp[] = Object.entries(rawProps)
    .map(([p, d]) => {
      if (!/^[a-z][A-Za-z0-9]*$/.test(p)) fail(`props.${p}: a prop name is lowerCamelCase`);
      if (RESERVED_PROPS.includes(p) || p.startsWith('aria') || p.startsWith('data')) {
        fail(
          `props.${p}: "${p}" is a box attribute (${RESERVED_PROPS.slice(0, 6).join(', ')}, aria-*, data-*, ...) and never reaches the view; rename the prop`,
          'view-spec-reserved',
        );
      }
      if (/^on[A-Z]/.test(p))
        fail(`props.${p}: a prop named on<Name> reads as an event; declare it under "events"`, 'view-spec-reserved');
      if (ELEMENT_MEMBERS.has(p)) fail(`props.${p}: "${p}" is a member of the web element`, 'view-spec-reserved');
      checkIdent(p, `props.${p}`);
      if (!isObj(d)) fail(`props.${p} must be { "type": ..., "default"?: ..., "doc"?: ... }`);
      keys(d, ['type', 'default', 'doc'], `props.${p}`);
      const type = scalarOrEnum(d.type, `props.${p}`);
      if (d.default !== undefined && !valueOk(type, d.default))
        fail(`props.${p}: default ${JSON.stringify(d.default)} is not a ${typeText(type)}`);
      return { name: p, type, default: d.default, doc: str(d.doc) };
    })
    .sort(byName);

  // events
  const rawEvents = json.events ?? {};
  if (!isObj(rawEvents)) fail('"events" must be an object');
  const events: ViewEvent[] = Object.entries(rawEvents)
    .map(([e, d]) => {
      if (!/^on[A-Z][A-Za-z0-9]*$/.test(e)) fail(`events.${e}: an event name is on<Name> (onLoad)`);
      const type = eventType(e);
      if (type === 'parentlayout' || RESERVED_EVENT.test(e))
        fail(
          `events.${e}: the box routes ${e} itself (pointer, keyboard, focus, scroll, form and layout events); rename the event`,
          'view-spec-reserved',
        );
      if (!isObj(d)) fail(`events.${e} must be { "payload"?: <record type>, "throttleMs"?: n, "doc"?: ... }`);
      keys(d, ['payload', 'throttleMs', 'doc'], `events.${e}`);
      let payload: ViewRecordType | null = null;
      if (d.payload !== undefined) {
        const found = types.get(d.payload);
        if (found?.kind !== 'record') fail(`events.${e}: payload "${d.payload}" must name a record of "types"`);
        payload = found;
      }
      const throttle = d.throttleMs ?? 0;
      if (!Number.isInteger(throttle) || throttle < 0) fail(`events.${e}: throttleMs must be a whole number of ms`);
      return { name: e, type, payload, throttleMs: throttle, doc: str(d.doc) };
    })
    .sort(byName);
  const domTypes = new Map<string, string>();
  for (const e of events) {
    if (domTypes.has(e.type)) fail(`events: ${domTypes.get(e.type)} and ${e.name} are both "${e.type}" events`);
    domTypes.set(e.type, e.name);
  }

  // commands
  const rawCommands = json.commands ?? {};
  if (!isObj(rawCommands)) fail('"commands" must be an object');
  const commands: ViewCommand[] = Object.entries(rawCommands)
    .map(([c, d]) => {
      if (!/^[a-z][A-Za-z0-9]*$/.test(c)) fail(`commands.${c}: a command name is lowerCamelCase`);
      if (ELEMENT_MEMBERS.has(c)) fail(`commands.${c}: "${c}" is a member of the web element`, 'view-spec-reserved');
      if (rawProps[c] !== undefined) fail(`commands.${c}: a prop has the same name`, 'view-spec-reserved');
      checkIdent(c, `commands.${c}`);
      if (!isObj(d)) fail(`commands.${c} must be { "parameters": [...], "returns": ... }`);
      keys(d, ['parameters', 'returns', 'doc'], `commands.${c}`);
      const params = d.parameters ?? [];
      if (!Array.isArray(params)) fail(`commands.${c}.parameters must be an array`);
      const parameters: ViewCommandParam[] = params.map((p: unknown, i: number) => {
        if (!isObj(p)) fail(`commands.${c}.parameters[${i}] must be { "name", "type" }`);
        keys(p, ['name', 'type'], `commands.${c}.parameters[${i}]`);
        if (typeof p.name !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(p.name))
          fail(`commands.${c}.parameters[${i}]: name must be lowerCamelCase`);
        checkIdent(p.name, `commands.${c}.${p.name}`);
        if (p.name === 'promise' || p.name === 'view')
          fail(`commands.${c}.${p.name}: "${p.name}" is the generated method's own parameter`, 'view-spec-reserved');
        return { name: p.name, type: scalarOrEnum(p.type, `commands.${c}.${p.name}`) };
      });
      if (new Set(parameters.map((p) => p.name)).size !== parameters.length)
        fail(`commands.${c}: a parameter name appears twice`);
      const returns =
        d.returns === undefined || d.returns === 'void' ? null : scalarOrEnum(d.returns, `commands.${c}.returns`);
      return { name: c, parameters, returns, doc: str(d.doc) };
    })
    .sort(byName);

  const view: ViewSpec = {
    name,
    tag,
    element: element ?? null,
    role,
    doc: str(json.doc),
    size,
    interactive,
    permissions,
    types: [...types.values()].sort(byName),
    props,
    events,
    commands,
    lines: [],
    signature: '',
  };
  view.lines = viewLines(view);
  view.signature = fnv1a64(view.lines.join('\n'));
  return view;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function valueOk(type: ViewValueType, v: unknown): boolean {
  switch (type.kind) {
    case 'string':
      return typeof v === 'string';
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'enum':
      return typeof v === 'string' && type.cases.includes(v);
    default:
      return false;
  }
}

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

// ---------------------------------------------------------------- generation

const banner = (c: string, v: ViewSpec, file: string): string =>
  `${c} Generated by \`bake native view gen\` from ${file} (signature ${v.signature}). Do not edit:\n` +
  `${c} change the spec and generate again. docs/design/native-views.md\n`;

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

/**
 * Every generated file of view `v` (from `parseViewSpec`): [{ path, text }], paths relative to
 * the output directory. `source`: the spec's file name for the headers. A pure function.
 */
export function viewFiles(
  v: ViewSpec,
  {
    clientFiles,
    source = `${v.name}.view.json`,
    web = `../${v.name}.web.js`,
    targets,
  }: ViewFilesOptions = {},
): { path: string; text: string }[] {
  // A view behind a built-in element (`element`) has no JS side: the element is the API.
  const js = v.element
    ? []
    : [
        ...(clientFiles ? clientFiles(v, { source, web, targets }) : []),
        { path: `${v.name}ElementBase.js`, text: webBase(v, source) },
      ];
  return [
    ...js,
    // Apple: two SwiftPM targets (docs/design/native-views.md §6): the Swift base with its
    // interop entry (`<Name>ViewSpec/`, built with `.interoperabilityMode(.Cxx)`, public API plain
    // Swift) and the C++ glue it imports internally (`<Name>ViewJSI/`, clang module <Name>ViewJSI).
    { path: `apple/${v.name}ViewSpec/${v.name}ViewSpec.swift`, text: swift(v, source) },
    { path: `apple/${v.name}ViewSpec/${v.name}ViewInterop.swift`, text: swiftInterop(v, source) },
    { path: `apple/${v.name}ViewJSI/include/${v.name}ViewJSIApple.h`, text: appleHeader(v, source) },
    { path: `apple/${v.name}ViewJSI/${v.name}ViewJSIApple.cpp`, text: appleCpp(v, source) },
    { path: `${v.name}ViewSpec.kt`, text: kotlin(v, source) },
    { path: `${snake(v.name)}_view_spec.rs`, text: rust(v, source) },
    { path: `${v.name}ViewJSI.h`, text: cpp(v, source) },
    { path: `${v.name}ViewAndroid.h`, text: cppAndroid(v, source) },
  ];
}

// --- TypeScript / JS

const tsType = (t: ViewType | null): string =>
  t === null ? 'void' : t.kind === 'string' || t.kind === 'number' || t.kind === 'boolean' ? t.kind : t.name;
const doc = (indent: string, text: string): string => (text ? `${indent}/** ${text} */\n` : '');

export function viewDeclarations(
  v: ViewSpec,
  source: string,
  {
    from = '@bake-native/core',
    box = `BakeNativeViewBoxProps<${v.name}Ref>`,
    boxFields = '',
    result = 'any',
  }: { from?: string; box?: string; boxFields?: string; result?: string } = {},
): string {
  const out = [banner('//', v, source)];
  out.push(`import type { BakeNativeViewBoxProps, BakeNativeViewRef } from '${from}';\n`);
  for (const t of v.types) {
    if (t.kind === 'enum') out.push(`export type ${t.name} = ${t.cases.map((c) => `'${c}'`).join(' | ')};\n`);
    else
      out.push(`export interface ${t.name} {\n${t.fields.map((f) => `  ${f.name}: ${tsType(f.type)};\n`).join('')}}\n`);
  }
  out.push(`\nexport interface ${v.name}Props extends ${box} {\n${boxFields}`);
  for (const p of v.props)
    out.push(
      doc('  ', p.doc + (p.default !== undefined ? ` Default: ${JSON.stringify(p.default)}.` : '')) +
        `  ${p.name}?: ${tsType(p.type)};\n`,
    );
  for (const e of v.events)
    out.push(doc('  ', e.doc) + `  ${e.name}?: (${e.payload ? `event: ${e.payload.name}` : ''}) => void;\n`);
  out.push(
    `}\n\n/** \`ref\` of <${v.name}>: its commands. Each settles once; a view that is gone rejects with \`E_DETACHED\`. */\n`,
  );
  out.push(`export interface ${v.name}Ref extends BakeNativeViewRef {\n`);
  for (const c of v.commands)
    out.push(
      doc('  ', c.doc) +
        `  ${c.name}(${c.parameters.map((p) => `${p.name}: ${tsType(p.type)}`).join(', ')}): Promise<${tsType(c.returns)}>;\n`,
    );
  out.push(`}\n\n${doc('', v.doc)}export declare function ${v.name}(props: ${v.name}Props): ${result};\n`);
  out.push(
    `/** The spec's signature (requires.views). */\nexport declare const ${v.name}Signature: '${v.signature}';\n`,
  );
  return out.join('');
}

// JavaScript shared by generated clients: the wire contract, property writes and event decoding.
// Each adapter emits its own component, hooks and public box types.
export function viewClientParts(v: ViewSpec, { source, web }: ViewClientOptions) {
  const webRegistration: string[] = [];
  if (web) {
    webRegistration.push(`import { define${v.name}Element } from '${web}';`);
    webRegistration.push('');
    webRegistration.push(`const WEB = import.meta.env.BAKE_TARGET === 'web';`);
    webRegistration.push(`// The web implementation registers <${v.tag}> (tree-shaken from native bundles).`);
    webRegistration.push(`if (WEB) define${v.name}Element();`);
  }
  const wire: string[] = [];
  const marker = JSON.stringify(viewMarker(v));
  wire.push('');
  wire.push(`/** What the core reads from <${v.tag}> (bake_document::native_view::MARKER). */`);
  wire.push(`const VIEW = ${marker};`);
  const enums = new Map<string, string[]>(
    v.props
      .filter((p): p is ViewProp & { type: ViewEnumType } => p.type.kind === 'enum')
      .map((p) => [p.type.name, p.type.cases]),
  );
  for (const [name, cases] of enums) wire.push(`const ${name.toUpperCase()} = ${JSON.stringify(cases)};`);
  wire.push(`export const ${v.name}Signature = '${v.signature}';`);
  wire.push('');
  wire.push(
    `/** The props in slot order (name order), enums as their case index, unset as null (the host's default). */`,
  );
  wire.push(`function slots(p) {`);
  wire.push(
    `  return [${v.props.map((p) => (p.type.kind === 'enum' ? `index(${p.type.name.toUpperCase()}, p.${p.name})` : `p.${p.name} ?? null`)).join(', ')}];`,
  );
  wire.push(`}`);
  if (enums.size) {
    wire.push(`function index(cases, value) {`);
    wire.push(`  const i = cases.indexOf(value);`);
    wire.push(`  return i < 0 ? null : i;`);
    wire.push(`}`);
  }
  wire.push('');
  const commands: string[] = [];
  for (const c of v.commands) {
    const args = c.parameters.map((p) => p.name).join(', ');
    commands.push(`    ${c.name}(${args}) { return viewCommand(el.current, '${v.name}', '${c.name}', [${args}]); },`);
  }
  return {
    header: banner('//', v, source),
    doc: doc('', v.doc),
    webRegistration,
    wire,
    commands,
    webSetters: v.props.map((p) => `    e.${p.name} = props.${p.name};`),
    events: v.events.map((e) => ({
      web: `on${e.type}`,
      webHandler: `props.${e.name} && ((ev) => props.${e.name}(${e.payload ? 'ev.detail' : ''}))`,
      native: `on${upperFirst(e.type)}`,
      nativeHandler: nativeEventHandler(e),
    })),
  };
}

// Native listeners receive event values in slot order, with enum values encoded as indices.
function nativeEventHandler(e: ViewEvent): string {
  const call = e.payload
    ? `{ ${e.payload.fields.map((f, i) => (f.type.kind === 'enum' ? `${f.name}: ${JSON.stringify(f.type.cases)}[v[${i}]]` : `${f.name}: v[${i}]`)).join(', ')} }`
    : '';
  return `props.${e.name} && ((v) => props.${e.name}(${call}))`;
}

function webBase(v: ViewSpec, source: string): string {
  const L = [banner('//', v, source)];
  L.push(
    `// The web implementation of <${v.tag}> extends this base: \`${kebab(v.name).replace(/-./g, (m) => m[1].toUpperCase())}ElementBase(HTMLElement)\``,
  );
  L.push(`// gives a class with the typed properties (applied in one \`update(changed)\` per task), the`);
  L.push(`// emit methods (CustomEvent, \`detail\` = the payload; throttled as the spec says) and command`);
  L.push(`// stubs to override (methods returning a Promise). A factory, so a native bundle that never`);
  L.push(`// calls it drops the code.`);
  L.push('');
  L.push(
    `export const ${v.name.toUpperCase()}_DEFAULTS = /* @__PURE__ */ Object.freeze(${JSON.stringify(Object.fromEntries(v.props.map((p) => [p.name, p.default ?? null])))});`,
  );
  L.push('');
  L.push(`export function ${kebab(v.name).replace(/-./g, (m) => m[1].toUpperCase())}ElementBase(HTMLElementClass) {`);
  L.push(`  const DEFAULTS = ${v.name.toUpperCase()}_DEFAULTS;`);
  L.push(`  return class ${v.name}ElementBase extends HTMLElementClass {`);
  L.push(`    #props = { ...DEFAULTS };`);
  L.push(`    #queued = false;`);
  L.push(`    #changed = new Set(Object.keys(DEFAULTS));`);
  for (const p of v.props) {
    L.push(`    get ${p.name}() { return this.#props.${p.name}; }`);
    L.push(`    set ${p.name}(value) { this.#set('${p.name}', value ?? DEFAULTS.${p.name}); }`);
  }
  L.push(`    #set(name, value) {`);
  L.push(`      if (Object.is(this.#props[name], value)) return;`);
  L.push(`      this.#props[name] = value;`);
  L.push(`      this.#changed.add(name);`);
  L.push(`      if (this.#queued) return;`);
  L.push(`      this.#queued = true;`);
  L.push(`      queueMicrotask(() => { this.#queued = false; this.flush(); });`);
  L.push(`    }`);
  L.push(`    /** Applies the props changed since the last call: \`update(changed)\` (all of them the first time). */`);
  L.push(`    flush() {`);
  L.push(`      if (!this.isConnected || !this.#changed.size) return;`);
  L.push(`      const changed = this.#changed;`);
  L.push(`      this.#changed = new Set();`);
  L.push(`      this.update(changed);`);
  L.push(`    }`);
  L.push(`    connectedCallback() {`);
  L.push(`      if (!this.style.display) this.style.display = 'inline-block';`);
  if (v.size.natural) {
    const [w, h] = v.size.natural;
    L.push(`      // A replaced element, as on native: the natural size (and ratio) unless CSS sizes the box.`);
    L.push(`      const cs = getComputedStyle(this);`);
    L.push(`      if (!this.style.width && cs.width === 'auto') this.style.width = '${w}px';`);
    L.push(`      if (!this.style.aspectRatio && cs.aspectRatio === 'auto') this.style.aspectRatio = '${w} / ${h}';`);
  }
  L.push(`      this.flush();`);
  L.push(`    }`);
  L.push(`    /** Override: apply \`changed\` (a Set of prop names) from \`this\`. */`);
  L.push(`    update(_changed) {}`);
  for (const c of v.commands) {
    L.push(`    /** Override${c.doc ? `: ${c.doc}` : ''} */`);
    L.push(`    async ${c.name}(${c.parameters.map((p) => p.name).join(', ')}) {`);
    L.push(
      `      throw Object.assign(new Error('${v.name}.${c.name} is not implemented on the web'), { code: 'E_UNIMPLEMENTED' });`,
    );
    L.push(`    }`);
  }
  for (const e of v.events) {
    const arg = e.payload ? 'detail' : '';
    const fire = `this.dispatchEvent(new CustomEvent('${e.type}', { detail: ${arg || 'null'} }))`;
    const what = e.payload ? ` with { ${e.payload.fields.map((f) => f.name).join(', ')} }` : '';
    const name = `emit${e.name.slice(2)}`;
    if (e.throttleMs) {
      L.push(`    #${e.type} = { last: -Infinity, held: null, timer: 0 };`);
      L.push(
        `    /** Fires \`${e.type}\`${what}, at most every ${e.throttleMs} ms (the newest held one fires when the window ends). */`,
      );
      L.push(`    ${name}(${arg}) {`);
      L.push(`      const t = this.#${e.type};`);
      L.push(`      const now = performance.now();`);
      L.push(`      if (now - t.last >= ${e.throttleMs}) {`);
      L.push(`        t.last = now;`);
      L.push(`        ${fire};`);
      L.push(`        return;`);
      L.push(`      }`);
      L.push(`      t.held = { detail: ${arg || 'null'} };`);
      L.push(`      if (t.timer) return;`);
      L.push(`      t.timer = setTimeout(() => {`);
      L.push(`        t.timer = 0;`);
      L.push(`        t.last = performance.now();`);
      L.push(`        const held = t.held;`);
      L.push(`        t.held = null;`);
      L.push(`        if (held) this.dispatchEvent(new CustomEvent('${e.type}', held));`);
      L.push(`      }, t.last + ${e.throttleMs} - now);`);
      L.push(`    }`);
    } else {
      L.push(`    /** Fires \`${e.type}\`${what}. */`);
      L.push(`    ${name}(${arg}) { ${fire}; }`);
    }
  }
  L.push(`  };`);
  L.push(`}`);
  return L.join('\n') + '\n';
}

// --- Swift (iOS / macOS): Swift <-> C++ interop, no Objective-C

const swiftType = (t: ViewValueType | null): string =>
  t === null
    ? 'Void'
    : t.kind === 'string'
      ? 'String'
      : t.kind === 'number'
        ? 'Double'
        : t.kind === 'boolean'
          ? 'Bool'
          : t.name;
const SWIFT_CASE_KEYWORDS = new Set([
  'default',
  'class',
  'struct',
  'enum',
  'protocol',
  'extension',
  'func',
  'var',
  'let',
  'in',
  'is',
  'as',
  'case',
  'switch',
  'break',
  'continue',
  'return',
  'for',
  'while',
  'repeat',
  'if',
  'else',
  'guard',
  'do',
  'try',
  'catch',
  'throw',
  'throws',
  'rethrows',
  'true',
  'false',
  'nil',
  'self',
  'Self',
  'super',
  'init',
  'deinit',
  'subscript',
  'static',
  'public',
  'private',
  'internal',
  'fileprivate',
  'open',
  'import',
  'typealias',
  'associatedtype',
  'operator',
  'inout',
  'where',
  'defer',
  'fallthrough',
]);
const swiftCase = (c: string): string => {
  const id = c.replace(/-([a-z])/g, (_, x: string) => x.toUpperCase());
  return SWIFT_CASE_KEYWORDS.has(id) ? `\`${id}\`` : id;
};
const swiftLit = (t: ViewValueType, v: any): string => (t.kind === 'enum' ? `.${swiftCase(v)}` : JSON.stringify(v));
/** A ViewValue `x` as the Swift type of `t` (generated decode, no lookup by name). */
const swiftDecode = (t: ViewValueType, x: string, dflt: any): string => {
  const or = dflt === undefined ? '' : ` ?? ${swiftLit(t, dflt)}`;
  if (t.kind === 'string') return `(${x}.kind == .string ? ${x}.text : nil)${or}`;
  if (t.kind === 'number') return `(${x}.kind == .number ? ${x}.number : nil)${or}`;
  if (t.kind === 'boolean') return `(${x}.kind == .bool ? ${x}.flag : nil)${or}`;
  return `(${x}.kind == .number ? ${t.name}(rawValue: Int(${x}.number)) : nil)${or}`;
};
const swiftEncode = (t: ViewValueType, slot: number, x: string): string => {
  if (t.kind === 'string') return `BakeViewValue(slot: ${slot}, kind: .string, flag: false, number: 0, text: ${x})`;
  if (t.kind === 'number') return `BakeViewValue(slot: ${slot}, kind: .number, flag: false, number: ${x}, text: "")`;
  if (t.kind === 'boolean') return `BakeViewValue(slot: ${slot}, kind: .bool, flag: ${x}, number: 0, text: "")`;
  return `BakeViewValue(slot: ${slot}, kind: .number, flag: false, number: Double(${x}.rawValue), text: "")`;
};

function swift(v: ViewSpec, source: string): string {
  const L = [banner('//', v, source)];
  L.push(`// Implement the view by subclassing ${v.name}ViewSpec: override makeView(), the setters, the`);
  L.push(`// commands, and call the emit methods. Everything else is generated: the typed decode of the`);
  L.push(`// core's ViewProps record (by slot, no JSON, no names), the change check, the typed event`);
  L.push(`// writer, and the command entry points the JSI host functions call through Swift <-> C++`);
  L.push(`// interop (${v.name}ViewJSI.h -> ${v.name}ViewJSIApple.cpp -> ${v.name}ViewInterop.swift). Plain Swift:`);
  L.push(`// no Objective-C runtime, no registration by name.`);
  L.push(`//`);
  L.push(`// Threads: the class is @MainActor (makeView, the setters, propsUpdated and the command bodies run`);
  L.push(`// on main); the emit and call methods are nonisolated (any thread).`);
  if (!v.commands.length) L.push('#if canImport(BakeNativeNativeViews)');
  L.push(`import BakeNativeNativeViews`);
  if (!v.commands.length) L.push('#endif');
  L.push(swiftBakeNativeImports(['BakeNativeKit', 'BakeNativeCore']).trimEnd());
  L.push('');
  L.push(doc('', v.doc) + `open class ${v.name}ViewSpec<V: AnyObject>: BakeNativeNativeView<V> {`);
  for (const t of v.types) {
    if (t.kind === 'enum') {
      L.push(`  public enum ${t.name}: Int, Sendable, CaseIterable {`);
      t.cases.forEach((c, i) => L.push(`    case ${swiftCase(c)} = ${i}`));
      L.push(`  }`);
    } else {
      L.push(`  public struct ${t.name}: Sendable, Equatable {`);
      for (const f of t.fields) L.push(`    public var ${f.name}: ${swiftType(f.type)}`);
      L.push(`    public init(${t.fields.map((f) => `${f.name}: ${swiftType(f.type)}`).join(', ')}) {`);
      for (const f of t.fields) L.push(`      self.${f.name} = ${f.name}`);
      L.push(`    }`);
      L.push(`  }`);
    }
  }
  L.push(`  public nonisolated final override class var viewName: String { ${JSON.stringify(v.name)} }`);
  L.push(`  public nonisolated final override class var signature: String { ${JSON.stringify(v.signature)} }`);
  if (v.interactive) L.push(`  public nonisolated class var isInteractive: Bool { true }`);
  if (v.permissions.length)
    L.push(`  public nonisolated class var permissions: [String] { ${JSON.stringify(v.permissions)} }`);
  L.push('');
  L.push(`  // MARK: props (main thread; called only for values that changed, then propsUpdated)`);
  for (const p of v.props) {
    const T = swiftType(p.type) + (p.default === undefined ? '?' : '');
    L.push(doc('  ', p.doc) + `  open func set${upperFirst(p.name)}(_ view: V, _ value: ${T}) {}`);
  }
  L.push(`  open func propsUpdated(_ view: V) {}`);
  L.push('');
  L.push(`  // MARK: commands (main thread; settle the promise once, from any thread)`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `${p.name}: ${swiftType(p.type)}`).join(', ');
    L.push(
      doc('  ', c.doc) +
        `  open func ${c.name}(_ view: V${params ? ', ' + params : ''}, promise: BakeNativePromise<${swiftType(c.returns)}>) {`,
    );
    L.push(`    promise.rejectUnimplemented("${v.name}.${c.name}")`);
    L.push(`  }`);
  }
  L.push('');
  L.push(`  // MARK: events (any thread)`);
  v.events.forEach((e, slot) => {
    const name = `emit${e.name.slice(2)}`;
    if (e.payload) {
      L.push(doc('  ', e.doc) + `  public nonisolated final func ${name}(_ view: V, _ event: ${e.payload.name}) {`);
      L.push(
        `    emit(view, event: ${slot}, [${e.payload.fields.map((f, i) => swiftEncode(f.type, i, `event.${f.name}`)).join(', ')}])`,
      );
      L.push(`  }`);
    } else {
      L.push(
        doc('  ', e.doc) + `  public nonisolated final func ${name}(_ view: V) { emit(view, event: ${slot}, []) }`,
      );
    }
  });
  L.push('');
  L.push(`  // MARK: generated (the core's ViewProps record -> typed setters)`);
  L.push(`  private struct Props: Equatable {`);
  for (const p of v.props) L.push(`    var ${p.name}: ${swiftType(p.type)}${p.default === undefined ? '?' : ''}`);
  L.push(`  }`);
  L.push(
    `  @_spi(BakeNativeGenerated) public final override func apply(_ view: V, _ props: [BakeViewValue], first: Bool) {`,
  );
  L.push(
    `    var next = Props(${v.props.map((p) => `${p.name}: ${p.default === undefined ? 'nil' : swiftLit(p.type, p.default)}`).join(', ')})`,
  );
  L.push(`    for value in props {`);
  L.push(`      switch value.slot {`);
  v.props.forEach((p, i) => L.push(`      case ${i}: next.${p.name} = ${swiftDecode(p.type, 'value', p.default)}`));
  L.push(`      default: break`);
  L.push(`      }`);
  L.push(`    }`);
  L.push(`    let last = state(view, as: Props.self)`);
  for (const p of v.props)
    L.push(`    if first || last?.${p.name} != next.${p.name} { set${upperFirst(p.name)}(view, next.${p.name}) }`);
  L.push(`    setState(view, next)`);
  L.push(`    propsUpdated(view)`);
  L.push(`  }`);
  if (!v.commands.length) return [...L, '}'].join('\n') + '\n';
  L.push('');
  L.push(`  // MARK: generated (JSI host functions -> commands; ${v.name}ViewJSI.h calls these through C++ interop)`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `${p.name}: ${swiftType(p.type)}`).join(', ');
    L.push(
      `  public nonisolated final func call${upperFirst(c.name)}(node: Int64${params ? ', ' + params : ''}, promise: BakeNativePromise<${swiftType(c.returns)}>) {`,
    );
    L.push(
      `    onMain(node: node, promise: promise) { view in self.${c.name}(view${c.parameters.map((p) => `, ${p.name}: ${p.name}`).join('')}, promise: promise) }`,
    );
    L.push(`  }`);
  }
  L.push('');
  L.push(`  /// Installs native.$views.${v.name}.* on a new runtime (core thread, before the bundle runs).`);
  L.push(`  public nonisolated final override func installCommands(engine: UnsafeMutableRawPointer) -> Bool {`);
  L.push(`    ${v.name}ViewInterop.install(`);
  L.push(`      engine: engine,`);
  v.commands.forEach((c, k) => {
    const args = c.parameters.map((p) => p.name);
    const conv = c.parameters.map((p) => `${p.name}: ${swiftFromInterop(p.type, p.name)}`).join(', ');
    L.push(`      ${c.name}: { [weak self] node${args.map((a) => ', ' + a).join('')}, handle in`);
    L.push(`        let promise = BakeNativePromise<${swiftType(c.returns)}>(handle: handle)`);
    L.push(`        guard let self else { return promise.rejectDetached("${v.name}.${c.name}") }`);
    L.push(`        self.call${upperFirst(c.name)}(node: node${conv ? ', ' + conv : ''}, promise: promise)`);
    L.push(`      }${k < v.commands.length - 1 ? ',' : ''}`);
  });
  L.push(`    )`);
  L.push(`  }`);
  L.push(`}`);
  return L.join('\n') + '\n';
}

/** A command argument as the interop closure hands it (C types) -> the Swift type. */
const swiftFromInterop = (t: ViewValueType, x: string): string =>
  t.kind === 'enum' ? `${t.name}(rawValue: Int(${x})) ?? .${swiftCase(t.cases[0])}` : x;
/** The interop closure's parameter type (C++ table -> Swift). */
const interopType = (t: ViewValueType): string =>
  t.kind === 'string' ? 'String' : t.kind === 'number' ? 'Double' : t.kind === 'boolean' ? 'Bool' : 'Int32';
/** The C function pointer's parameters for one argument. */
const cParams = (t: ViewValueType, n: string): string =>
  t.kind === 'string'
    ? `const char *${n}, size_t ${n}Length`
    : t.kind === 'number'
      ? `double ${n}`
      : t.kind === 'boolean'
        ? `bool ${n}`
        : `int32_t ${n}`;
const cArgs = (t: ViewValueType, n: string): string =>
  t.kind === 'string' ? `${n}.data(), ${n}.size()` : t.kind === 'enum' ? `static_cast<int32_t>(${n})` : n;

/** Swift (interop mode, internal): the C++ table of command entry points, filled with thunks. */
function swiftInterop(v: ViewSpec, source: string): string {
  const ns = `bake.views.${snake(v.name)}.apple`;
  const L = [banner('//', v, source)];
  L.push(`// The Swift <-> C++ interop half of ${v.name}ViewSpec: fills the C++ table ${v.name}ViewJSIApple.cpp`);
  L.push(`// calls (one C function per command, typed arguments, the promise handle) and installs the JSI host`);
  L.push(`// functions on a runtime. Compiled with \`.interoperabilityMode(.Cxx)\`; the C++ module is imported`);
  L.push(`// \`internal\`, so the module's public interface stays plain Swift.`);
  L.push(`internal import ${v.name}ViewJSI`);
  L.push('');
  L.push(`enum ${v.name}ViewInterop {`);
  L.push(`  /// The command closures (JS thread): node id, the arguments, the \`bake_js_promise *\` they own.`);
  L.push(`  final class Entries: @unchecked Sendable {`);
  const sig = (c: ViewCommand): string =>
    `@Sendable (Int64${c.parameters.map((p) => ', ' + interopType(p.type)).join('')}, UnsafeMutableRawPointer) -> Void`;
  for (const c of v.commands) L.push(`    let ${c.name}: ${sig(c)}`);
  L.push(`    init(${v.commands.map((c) => `${c.name}: @escaping ${sig(c)}`).join(', ')}) {`);
  for (const c of v.commands) L.push(`      self.${c.name} = ${c.name}`);
  L.push(`    }`);
  L.push(`  }`);
  L.push('');
  L.push(`  /// JS thread. False when \`engine\` is not an BakeNative runtime with a JS-thread invoker.`);
  L.push(
    `  static func install(engine: UnsafeMutableRawPointer, ${v.commands.map((c) => `${c.name}: @escaping ${sig(c)}`).join(', ')}) -> Bool {`,
  );
  L.push(`    var table = ${ns}.Table()`);
  L.push(
    `    table.ctx = Unmanaged.passRetained(Entries(${v.commands.map((c) => `${c.name}: ${c.name}`).join(', ')})).toOpaque()`,
  );
  L.push(`    table.release = { ctx in Unmanaged<Entries>.fromOpaque(ctx!).release() }`);
  for (const c of v.commands) {
    const ps = c.parameters.map((p) => (p.type.kind === 'string' ? `${p.name}, ${p.name}Length` : p.name));
    const as = c.parameters.map((p) =>
      p.type.kind === 'string'
        ? `String(decoding: UnsafeRawBufferPointer(start: ${p.name}, count: ${p.name}Length), as: UTF8.self)`
        : p.name,
    );
    L.push(`    table.${c.name} = { ctx, node${ps.map((x) => ', ' + x).join('')}, promise in`);
    L.push(
      `      Unmanaged<Entries>.fromOpaque(ctx!).takeUnretainedValue().${c.name}(node${as.map((x) => ', ' + x).join('')}, promise!)`,
    );
    L.push(`    }`);
  }
  L.push(`    return ${ns}.install(engine, table)`);
  L.push(`  }`);
  L.push(`}`);
  return L.join('\n') + '\n';
}

/** C++ (Apple): the interop-visible table of entry points. No JSI in it (Swift imports it). */
function appleHeader(v: ViewSpec, source: string): string {
  const L = [banner('//', v, source)];
  L.push(`// What ${v.name}ViewInterop.swift sees of the JSI glue: one C function pointer per command and the`);
  L.push(`// install call. C++ only (empty to C, so a plain-Swift client scanning the module sees nothing).`);
  L.push(`#pragma once`);
  L.push(`#ifdef __cplusplus`);
  L.push(`#include <cstddef>`);
  L.push(`#include <cstdint>`);
  L.push('');
  L.push(`namespace bake::views::${snake(v.name)}::apple {`);
  L.push('');
  L.push(
    `/// Command entry points (JS thread). \`promise\` is an \`bake_js_promise *\` the callee owns and settles once.`,
  );
  L.push(`struct Table {`);
  L.push(`  void *ctx = nullptr;`);
  L.push(`  /// Called once when the runtime drops the commands.`);
  L.push(`  void (*release)(void *ctx) = nullptr;`);
  for (const c of v.commands) {
    L.push(
      `  void (*${c.name})(void *ctx, int64_t node${c.parameters.map((p) => ', ' + cParams(p.type, p.name)).join('')}, void *promise) = nullptr;`,
    );
  }
  L.push(`};`);
  L.push('');
  L.push(
    `/// Installs native.$views.${v.name}.* on the runtime of \`engine\` (an \`bake_engine *\`; JS thread, before`,
  );
  L.push(`/// the bundle runs). Takes the table (released with it). False, with the table released, when it cannot.`);
  L.push(`bool install(void *engine, Table table);`);
  L.push('');
  L.push(`}  // namespace bake::views::${snake(v.name)}::apple`);
  L.push(`#endif`);
  return L.join('\n') + '\n';
}

/** C++ (Apple): `Commands` over the table, and the install. */
function appleCpp(v: ViewSpec, source: string): string {
  const ns = snake(v.name);
  const L = [banner('//', v, source)];
  L.push(`#include "${v.name}ViewJSIApple.h"`);
  L.push(`#include "../../${v.name}ViewJSI.h"`);
  L.push('');
  L.push(`namespace bake::views::${ns}::apple {`);
  L.push(`namespace {`);
  L.push(`struct Impl final : ::bake::views::${ns}::Commands {`);
  L.push(`  Table t;`);
  L.push(`  explicit Impl(Table table) : t(table) {}`);
  L.push(`  ~Impl() override {`);
  L.push(`    if (t.release) t.release(t.ctx);`);
  L.push(`  }`);
  for (const c of v.commands) {
    L.push(
      `  void ${c.name}(int64_t node${c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('')}, Promise promise) override {`,
    );
    L.push(
      `    if (auto *h = promise.release()) t.${c.name}(t.ctx, node${c.parameters.map((p) => ', ' + cArgs(p.type, p.name)).join('')}, h);`,
    );
    L.push(`  }`);
  }
  L.push(`};`);
  L.push(`}  // namespace`);
  L.push('');
  L.push(`bool install(void *engine, Table table) {`);
  L.push(`  auto impl = std::make_shared<Impl>(table);`);
  L.push(`  auto *rt = static_cast<facebook::jsi::Runtime *>(bake_engine_jsi(static_cast<bake_engine *>(engine)));`);
  L.push(`  if (!rt) return false;`);
  L.push(`  // Nothing may unwind into Swift.`);
  L.push(`  try {`);
  L.push(`    ::bake::views::${ns}::install(*rt, impl);`);
  L.push(`    return true;`);
  L.push(`  } catch (...) {`);
  L.push(`    return false;`);
  L.push(`  }`);
  L.push(`}`);
  L.push('');
  L.push(`}  // namespace bake::views::${ns}::apple`);
  return L.join('\n') + '\n';
}

// --- Kotlin (Android): kolibri JNI peers

const ktType = (t: ViewValueType | null): string =>
  t === null
    ? 'Unit'
    : t.kind === 'string'
      ? 'String'
      : t.kind === 'number'
        ? 'Double'
        : t.kind === 'boolean'
          ? 'Boolean'
          : t.name;
const ktCase = (c: string): string => c.replace(/-/g, '_').toUpperCase();
const ktLit = (t: ViewValueType, v: any): string =>
  t.kind === 'enum'
    ? `${t.name}.${ktCase(v)}`
    : t.kind === 'number'
      ? Number.isInteger(v)
        ? `${v}.0`
        : String(v)
      : JSON.stringify(v);
const ktDecode = (t: ViewValueType, x: string, dflt: any): string => {
  const or = dflt === undefined ? '' : ` ?: ${ktLit(t, dflt)}`;
  if (t.kind === 'string') return `(if (${x}.kind == ViewValueKind.STRING) ${x}.text else null)${or}`;
  if (t.kind === 'number') return `(if (${x}.kind == ViewValueKind.NUMBER) ${x}.number else null)${or}`;
  if (t.kind === 'boolean') return `(if (${x}.kind == ViewValueKind.BOOL) ${x}.flag else null)${or}`;
  return `(if (${x}.kind == ViewValueKind.NUMBER && ${x}.number == ${x}.number.toInt().toDouble()) ${t.name}.entries.getOrNull(${x}.number.toInt()) else null)${or}`;
};
const ktEncode = (t: ViewValueType, slot: number, x: string): string => {
  if (t.kind === 'string') return `ViewValue(${slot}, ViewValueKind.STRING, false, 0.0, ${x})`;
  if (t.kind === 'number') return `ViewValue(${slot}, ViewValueKind.NUMBER, false, ${x}, "")`;
  if (t.kind === 'boolean') return `ViewValue(${slot}, ViewValueKind.BOOL, ${x}, 0.0, "")`;
  return `ViewValue(${slot}, ViewValueKind.NUMBER, false, ${x}.ordinal.toDouble(), "")`;
};

function kotlin(v: ViewSpec, source: string): string {
  const commands = v.commands.length > 0;
  const L = [banner('//', v, source)];
  L.push(`package com.bakenative.views.generated`);
  L.push('');
  L.push(`import android.view.View`);
  L.push(`import com.bakenative.abi.ViewValue`);
  L.push(`import com.bakenative.abi.ViewValueKind`);
  L.push(`import com.bakenative.views.BakeNativeNativeView`);
  if (commands) {
    L.push(`import com.bakenative.views.BakeNativePromise`);
    L.push(`import io.github.expo.kolibri.CalledFromNative`);
  }
  L.push('');
  L.push(`/**`);
  L.push(` * ${v.doc || v.name}`);
  L.push(` *`);
  L.push(
    ` * Implement the view by extending this class: makeView(), the setters${commands ? ', the commands' : ''}; call the`,
  );
  L.push(` * emit functions. Generated: the typed decode of the core's ViewProps record (by slot), the change`);
  if (commands) {
    L.push(` * check, the typed event writer, and the command entry points the JSI host functions call through`);
    L.push(` * kolibri (\`@CalledFromNative\`, R8 keeps them and this class's name; ${v.name}ViewJSI.h).`);
  } else {
    L.push(` * check, and the typed event writer.`);
  }
  L.push(` */`);
  if (commands) L.push(`@CalledFromNative(by = "${v.name}ViewJSI.h")`);
  L.push(`abstract class ${v.name}ViewSpec<V : View> : BakeNativeNativeView<V>("${v.name}", "${v.signature}") {`);
  for (const t of v.types) {
    if (t.kind === 'enum') {
      L.push(`    enum class ${t.name} { ${t.cases.map(ktCase).join(', ')} }`);
    } else {
      L.push(`    data class ${t.name}(${t.fields.map((f) => `val ${f.name}: ${ktType(f.type)}`).join(', ')})`);
    }
  }
  if (v.interactive || v.permissions.length) {
    L.push('');
    L.push(`    companion object {`);
    if (v.interactive) L.push(`        const val INTERACTIVE: Boolean = true`);
    if (v.permissions.length)
      L.push(
        `        val PERMISSIONS: List<String> = listOf(${v.permissions.map((p) => JSON.stringify(p)).join(', ')})`,
      );
    L.push(`    }`);
    if (v.interactive) L.push(`    val isInteractive: Boolean = true`);
  }
  L.push('');
  L.push(`    // props (main thread; called only for values that changed, then propsUpdated)`);
  for (const p of v.props)
    L.push(
      `    open fun set${upperFirst(p.name)}(view: V, value: ${ktType(p.type)}${p.default === undefined ? '?' : ''}) {}`,
    );
  L.push(`    open fun propsUpdated(view: V) {}`);
  L.push('');
  if (commands) L.push(`    // commands (main thread; settle the promise once, from any thread)`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `${p.name}: ${ktType(p.type)}`).join(', ');
    L.push(
      `    open fun ${c.name}(view: V${params ? ', ' + params : ''}, promise: BakeNativePromise<${ktType(c.returns)}>) {`,
    );
    L.push(`        promise.reject("E_UNIMPLEMENTED", "${v.name}.${c.name} is not implemented")`);
    L.push(`    }`);
  }
  if (commands) L.push('');
  L.push(`    // events (any thread)`);
  v.events.forEach((e, slot) => {
    const name = `emit${e.name.slice(2)}`;
    if (e.payload)
      L.push(
        `    fun ${name}(view: V, event: ${e.payload.name}) = emit(view, ${slot}, listOf(${e.payload.fields.map((f, i) => ktEncode(f.type, i, `event.${f.name}`)).join(', ')}))`,
      );
    else L.push(`    fun ${name}(view: V) = emit(view, ${slot}, emptyList())`);
  });
  L.push('');
  L.push(`    // generated: the ViewProps values (by slot, copied from the record) -> typed setters`);
  if (v.props.length) {
    L.push(
      `    private data class Props(${v.props.map((p) => `val ${p.name}: ${ktType(p.type)}${p.default === undefined ? '?' : ''}`).join(', ')})`,
    );
    L.push(`    final override fun apply(view: V, props: List<ViewValue>, first: Boolean) {`);
    for (const p of v.props)
      L.push(
        `        var ${p.name}: ${ktType(p.type)}${p.default === undefined ? '? = null' : ` = ${ktLit(p.type, p.default)}`}`,
      );
    L.push(`        for (value in props) {`);
    L.push(`            when (value.slot) {`);
    v.props.forEach((p, i) => L.push(`                ${i} -> ${p.name} = ${ktDecode(p.type, 'value', p.default)}`));
    L.push(`            }`);
    L.push(`        }`);
    L.push(`        val next = Props(${v.props.map((p) => p.name).join(', ')})`);
    L.push(`        @Suppress("UNCHECKED_CAST") val last = state(view) as Props?`);
    for (const p of v.props)
      L.push(`        if (first || last?.${p.name} != next.${p.name}) set${upperFirst(p.name)}(view, next.${p.name})`);
    L.push(`        setState(view, next)`);
    L.push(`        propsUpdated(view)`);
    L.push(`    }`);
  } else {
    L.push(`    final override fun apply(view: V, props: List<ViewValue>, first: Boolean) = propsUpdated(view)`);
  }
  if (commands) L.push('', `    // generated: JSI host functions -> commands (called from C++ through kolibri)`);
  for (const c of v.commands) {
    // An enum crosses JNI as its case index (the C++ side checked the range).
    const params = c.parameters.map((p) => `${p.name}: ${p.type.kind === 'enum' ? 'Int' : ktType(p.type)}`).join(', ');
    L.push(`    @CalledFromNative`);
    L.push(
      `    fun call${upperFirst(c.name)}(node: Long${params ? ', ' + params : ''}, promise: BakeNativePromise<${ktType(c.returns)}>) =`,
    );
    L.push(
      `        onMain(node, promise) { view -> ${c.name}(view${c.parameters.map((p) => `, ${p.type.kind === 'enum' ? `${p.type.name}.entries[${p.name}]` : p.name}`).join('')}, promise) }`,
    );
  }
  L.push(`}`);
  return L.join('\n') + '\n';
}

// --- Rust (Windows): a trait + typed decode / emit, compiled against bake_runtime::native_views

const rsIdent = (n: string): string =>
  snake(n).replace(
    /^(type|loop|move|ref|self|match|mod|use|fn|impl|trait|struct|enum|const|static|crate|super|where|async|await|dyn|box|in|as|break|continue|else|false|true|for|if|let|mut|pub|return|unsafe|while|extern)$/,
    'r#$1',
  );
const rsType = (t: ViewValueType | null): string =>
  t === null
    ? '()'
    : t.kind === 'string'
      ? 'String'
      : t.kind === 'number'
        ? 'f64'
        : t.kind === 'boolean'
          ? 'bool'
          : t.name;
const rsCase = (c: string): string => c.split('-').map(upperFirst).join('');
const rsLit = (t: ViewValueType, v: any): string =>
  t.kind === 'enum'
    ? `${t.name}::${rsCase(v)}`
    : t.kind === 'string'
      ? `${JSON.stringify(v)}.to_owned()`
      : t.kind === 'number'
        ? Number.isInteger(v)
          ? `${v}.0`
          : String(v)
        : String(v);
const rsDecode = (t: ViewValueType, x: string): string => {
  if (t.kind === 'string') return `match ${x} { ViewArg::Text(s) => Some(s.clone()), _ => None }`;
  if (t.kind === 'number') return `match ${x} { ViewArg::Number(n) => Some(*n), _ => None }`;
  if (t.kind === 'boolean') return `match ${x} { ViewArg::Bool(b) => Some(*b), _ => None }`;
  return `match ${x} { ViewArg::Number(n) => ${t.name}::from_index(*n), _ => None }`;
};
const rsEncode = (t: ViewValueType, x: string): string => {
  if (t.kind === 'string') return `ViewArg::Text(${x}.clone())`;
  if (t.kind === 'number') return `ViewArg::Number(${x})`;
  if (t.kind === 'boolean') return `ViewArg::Bool(${x})`;
  return `ViewArg::Number(${x} as u32 as f64)`;
};

function rust(v: ViewSpec, source: string): string {
  const L = [banner('//', v, source)];
  L.push(`//! ${v.doc || v.name}: implement [\`${v.name}View\`] and register it with`);
  L.push(`//! \`bake_runtime::native_views::ViewRegistry::register::<${v.name}Spec<YourView>>\`. Generated: the typed`);
  L.push(`//! decode of the core's \`ViewProps\` record (by slot), the change check, the typed emitters and`);
  L.push(`//! the command entry points (called from the JSI host functions, ${v.name}ViewJSI.h).`);
  L.push(`#![allow(clippy::all, unused_variables, dead_code)]`);
  L.push('');
  L.push(`use bake_runtime::native_views::{CommandArgs, Emitter, NativeView, Promise, ViewArg, ViewError};`);
  L.push('');
  L.push(`pub const NAME: &str = ${JSON.stringify(v.name)};`);
  L.push(`pub const SIGNATURE: &str = ${JSON.stringify(v.signature)};`);
  if (v.interactive) L.push(`pub const INTERACTIVE: bool = true;`);
  if (v.permissions.length)
    L.push(`pub const PERMISSIONS: &[&str] = &[${v.permissions.map((p) => JSON.stringify(p)).join(', ')}];`);
  L.push('');
  for (const t of v.types) {
    if (t.kind === 'enum') {
      L.push(`#[derive(Clone, Copy, Debug, PartialEq, Eq)]`);
      L.push(`pub enum ${t.name} {`);
      t.cases.forEach((c, i) => L.push(`    ${rsCase(c)} = ${i},`));
      L.push(`}`);
      L.push(`impl ${t.name} {`);
      L.push(`    pub fn from_index(i: f64) -> Option<Self> {`);
      L.push(`        match i as i64 {`);
      t.cases.forEach((c, i) => L.push(`            ${i} => Some(Self::${rsCase(c)}),`));
      L.push(`            _ => None,`);
      L.push(`        }`);
      L.push(`    }`);
      L.push(`}`);
    } else {
      L.push(`#[derive(Clone, Debug, PartialEq)]`);
      L.push(`pub struct ${t.name} {`);
      for (const f of t.fields) L.push(`    pub ${rsIdent(f.name)}: ${rsType(f.type)},`);
      L.push(`}`);
    }
  }
  L.push('');
  L.push(`/// The props, decoded (absent values are the spec defaults).`);
  L.push(`#[derive(Clone, Debug, PartialEq)]`);
  L.push(`pub struct ${v.name}Props {`);
  for (const p of v.props)
    L.push(`    pub ${rsIdent(p.name)}: ${p.default === undefined ? `Option<${rsType(p.type)}>` : rsType(p.type)},`);
  L.push(`}`);
  L.push(`impl Default for ${v.name}Props {`);
  L.push(`    fn default() -> Self {`);
  L.push(
    `        Self { ${v.props.map((p) => `${rsIdent(p.name)}: ${p.default === undefined ? 'None' : rsLit(p.type, p.default)}`).join(', ')} }`,
  );
  L.push(`    }`);
  L.push(`}`);
  L.push(`impl ${v.name}Props {`);
  L.push(`    /// From the \`ViewProps\` values in slot order.`);
  L.push(`    pub fn decode(values: &[ViewArg]) -> Self {`);
  L.push(`        let mut p = Self::default();`);
  v.props.forEach((p, i) => {
    const d = rsDecode(p.type, `&values[${i}]`);
    if (p.default === undefined)
      L.push(`        if let Some(v) = values.get(${i}) { p.${rsIdent(p.name)} = ${rsDecode(p.type, 'v')}; }`);
    else
      L.push(
        `        if let Some(v) = values.get(${i}).and_then(|v| ${rsDecode(p.type, 'v')}) { p.${rsIdent(p.name)} = v; }`,
      );
    void d;
  });
  L.push(`        p`);
  L.push(`    }`);
  L.push(`}`);
  L.push('');
  L.push(`/// ${v.name}: implement the setters and commands; \`make_view\` creates the platform view.`);
  L.push(`pub trait ${v.name}View: Send + 'static {`);
  L.push(`    type View: 'static;`);
  L.push(`    fn make_view(&mut self, events: ${v.name}Events) -> Self::View;`);
  for (const p of v.props)
    L.push(
      `    fn set_${snake(p.name)}(&mut self, view: &mut Self::View, value: ${p.default === undefined ? `Option<${rsType(p.type)}>` : rsType(p.type)}) {}`,
    );
  L.push(`    fn props_updated(&mut self, view: &mut Self::View) {}`);
  for (const c of v.commands) {
    L.push(
      `    fn ${snake(c.name)}(&mut self, view: &mut Self::View${c.parameters.map((p) => `, ${rsIdent(p.name)}: ${rsType(p.type)}`).join('')}, promise: Promise<${rsType(c.returns)}>) {`,
    );
    L.push(`        promise.reject(ViewError::unimplemented("${v.name}.${c.name}"));`);
    L.push(`    }`);
  }
  L.push(`}`);
  L.push('');
  L.push(`/// The view's typed events (any thread).`);
  L.push(`#[derive(Clone)]`);
  L.push(`pub struct ${v.name}Events(pub Emitter);`);
  L.push(`impl ${v.name}Events {`);
  v.events.forEach((e, slot) => {
    if (e.payload) {
      L.push(`    pub fn ${snake(e.name.slice(2))}(&self, event: &${e.payload.name}) {`);
      L.push(
        `        self.0.emit(${slot}, &[${e.payload.fields.map((f) => rsEncode(f.type, `event.${rsIdent(f.name)}`)).join(', ')}]);`,
      );
      L.push(`    }`);
    } else L.push(`    pub fn ${snake(e.name.slice(2))}(&self) { self.0.emit(${slot}, &[]); }`);
  });
  L.push(`}`);
  L.push('');
  L.push(`/// The generated half of the view: the registry drives it.`);
  L.push(`pub struct ${v.name}Spec<T: ${v.name}View> { pub imp: T }`);
  L.push(`impl<T: ${v.name}View> NativeView for ${v.name}Spec<T> {`);
  L.push(`    type View = (T::View, ${v.name}Props);`);
  L.push(`    const NAME: &'static str = NAME;`);
  L.push(`    const SIGNATURE: &'static str = SIGNATURE;`);
  L.push(
    `    const COMMANDS: &'static [&'static str] = &[${v.commands.map((c) => JSON.stringify(c.name)).join(', ')}];`,
  );
  L.push(`    fn make_view(&mut self, emitter: Emitter) -> Self::View {`);
  L.push(`        (self.imp.make_view(${v.name}Events(emitter)), ${v.name}Props::default())`);
  L.push(`    }`);
  L.push(`    fn apply(&mut self, view: &mut Self::View, values: &[ViewArg], first: bool) {`);
  L.push(`        let next = ${v.name}Props::decode(values);`);
  L.push(`        let (v, last) = view;`);
  for (const p of v.props) {
    const id = rsIdent(p.name);
    L.push(`        if first || last.${id} != next.${id} { self.imp.set_${snake(p.name)}(v, next.${id}.clone()); }`);
  }
  L.push(`        *last = next;`);
  L.push(`        self.imp.props_updated(v);`);
  L.push(`    }`);
  L.push(`    fn command(&mut self, view: &mut Self::View, command: usize, args: CommandArgs) {`);
  L.push(`        match command {`);
  v.commands.forEach((c, i) => {
    const decl = c.parameters
      .map(
        (p, j) =>
          `let ${rsIdent(p.name)} = match args.get(${j}).and_then(|a| ${rsDecode(p.type, 'a')}) { Some(x) => x, None => return args.reject_type(${j}, "${typeText(p.type)}") };`,
      )
      .join(' ');
    L.push(
      `            ${i} => { ${decl} let promise = args.promise(); self.imp.${snake(c.name)}(&mut view.0${c.parameters.map((p) => `, ${rsIdent(p.name)}`).join('')}, promise); }`,
    );
  });
  L.push(`            _ => args.reject_unknown(),`);
  L.push(`        }`);
  L.push(`    }`);
  L.push(`}`);
  rustEntryPoints(L, v);
  return L.join('\n') + '\n';
}

/** A command argument across the C ABI between the Rust-host glue (C++) and Rust. */
function abiArg(p: ViewCommandParam): { cpp: string; call: string; rs: string; arg: string } {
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

/** Rust hosts: the `extern "C"` command entry points the JSI glue calls (`BAKE_VIEWS_RUST_HOST` in
 *  <Name>ViewJSI.h) and the install of that glue on a runtime. */
function rustEntryPoints(L: string[], v: ViewSpec) {
  const ns = snake(v.name);
  L.push('');
  L.push(`// Rust hosts (Windows): the JSI host functions of ${v.name}ViewJSI.h (compiled with BAKE_VIEWS_RUST_HOST)`);
  L.push(`// convert their arguments and call these entry points, which post the typed call to the host's main`);
  L.push(`// thread (\`ViewHost\`); the host runs it on its \`ViewRegistry\` (\`ViewCall::run\`).`);
  v.commands.forEach((c, i) => {
    const args = c.parameters.map(abiArg);
    L.push(`#[unsafe(no_mangle)]`);
    L.push(
      `pub unsafe extern "C" fn bake_view_${ns}_${snake(c.name)}(host: *const std::ffi::c_void, node: i64${args.map((a) => `, ${a.rs}`).join('')}, promise: *mut std::ffi::c_void) {`,
    );
    L.push(
      `    unsafe { bake_runtime::native_views::ViewHost::enter(host, NAME, ${i}, node, vec![${args.map((a) => a.arg).join(', ')}], promise) }`,
    );
    L.push(`}`);
  });
  L.push('');
  L.push(`unsafe extern "C" {`);
  L.push(
    `    fn bake_view_${ns}_install(engine: *mut std::ffi::c_void, host: *const std::ffi::c_void, release: unsafe extern "C" fn(*const std::ffi::c_void)) -> bool;`,
  );
  L.push(`}`);
  L.push('');
  L.push(
    `/// Installs native.$views.${v.name}.* on a runtime (\`Modules::on_engine\`, the JS thread) for a Rust host whose`,
  );
  L.push(
    `/// build compiles ${v.name}ViewJSI.h with BAKE_VIEWS_RUST_HOST. False when the engine is not an BakeNative one.`,
  );
  L.push(
    `pub fn install_jsi(engine: *mut std::ffi::c_void, host: std::sync::Arc<bake_runtime::native_views::ViewHost>) -> bool {`,
  );
  L.push(
    `    unsafe { bake_view_${ns}_install(engine, host.into_raw(), bake_runtime::native_views::ViewHost::release_raw) }`,
  );
  L.push(`}`);
}

// --- C++: the commands as JSI host functions

const cppType = (t: ViewValueType | null): string =>
  t === null
    ? 'void'
    : t.kind === 'string'
      ? 'std::string'
      : t.kind === 'number'
        ? 'double'
        : t.kind === 'boolean'
          ? 'bool'
          : t.name;
const cppArg = (t: ViewValueType, i: number): string => {
  if (t.kind === 'string')
    return `args[${i + 1}].isString() ? std::optional<std::string>(args[${i + 1}].getString(rt).utf8(rt)) : std::nullopt`;
  if (t.kind === 'number')
    return `args[${i + 1}].isNumber() ? std::optional<double>(args[${i + 1}].getNumber()) : std::nullopt`;
  if (t.kind === 'boolean')
    return `args[${i + 1}].isBool() ? std::optional<bool>(args[${i + 1}].getBool()) : std::nullopt`;
  return `args[${i + 1}].isNumber() ? ${t.name}FromIndex(args[${i + 1}].getNumber()) : std::nullopt`;
};

function cpp(v: ViewSpec, source: string): string {
  const ns = snake(v.name);
  const L = [banner('//', v, source)];
  L.push(`// native.$views.${v.name}.<command>(node, ...args) -> Promise: one JSI host function per command.`);
  L.push(`// Each converts its JSI arguments to C++ types here (no JSON, no lookup by name) and calls the`);
  L.push(`// platform's generated entry point: Swift (C++ interop: ${v.name}ViewSpec.call<Command>), Kotlin`);
  L.push(`// (kolibri: ${v.name}ViewSpec.call<Command>) or Rust (extern "C" bake_view_${ns}_<command>).`);
  L.push(`// The platform side hops to main once, resolves the node to its view (queued until attach;`);
  L.push(`// E_DETACHED after removal) and settles the promise on the JS thread through bake::views::Promise.`);
  L.push(`#pragma once`);
  L.push(`#include <jsi/jsi.h>`);
  L.push(`#include <cstdint>`);
  L.push(`#include <memory>`);
  L.push(`#include <optional>`);
  L.push(`#include <string>`);
  L.push(`#include "BakeNativeViews.h"  // bake::views::Promise, bake::views::define (runtime support)`);
  L.push('');
  L.push(`namespace bake::views::${ns} {`);
  L.push('');
  for (const t of v.types.filter((t): t is ViewEnumType => t.kind === 'enum')) {
    L.push(`enum class ${t.name} : int32_t { ${t.cases.map((c, i) => `${rsCase(c)} = ${i}`).join(', ')} };`);
    L.push(`inline std::optional<${t.name}> ${t.name}FromIndex(double i) {`);
    L.push(
      `  return i >= 0 && i < ${t.cases.length} && i == static_cast<int32_t>(i) ? std::optional<${t.name}>(static_cast<${t.name}>(static_cast<int32_t>(i))) : std::nullopt;`,
    );
    L.push(`}`);
  }
  L.push('');
  L.push(`/// The platform's command entry points (generated per platform; main-thread hop inside).`);
  L.push(`struct Commands {`);
  L.push(`  virtual ~Commands() = default;`);
  for (const c of v.commands) {
    L.push(
      `  virtual void ${c.name}(int64_t node${c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('')}, Promise promise) = 0;`,
    );
  }
  L.push(`};`);
  L.push('');
  L.push(
    `/// Installs native.$views.${v.name}.{${v.commands.map((c) => c.name).join(', ')}} on \`rt\` (the JS thread, before the bundle runs).`,
  );
  L.push(`inline void install(facebook::jsi::Runtime &rt, std::shared_ptr<Commands> impl) {`);
  L.push(`  using namespace facebook;`);
  for (const c of v.commands) {
    const n = c.parameters.length;
    L.push(
      `  define(rt, "${v.name}", "${c.name}", ${n + 1}, [impl](jsi::Runtime &rt, const jsi::Value *args, size_t count, Promise promise) {`,
    );
    L.push(
      `    if (count < ${n + 1} || !args[0].isNumber()) return promise.reject("E_INVALID", "${v.name}.${c.name}: expected (node${c.parameters.map((p) => `, ${p.name}: ${typeText(p.type)}`).join('')})");`,
    );
    c.parameters.forEach((p, i) => {
      L.push(`    auto ${p.name} = ${cppArg(p.type, i)};`);
      L.push(
        `    if (!${p.name}) return promise.reject("E_INVALID", "${v.name}.${c.name}: ${p.name} must be ${typeText(p.type).replace(/'/g, "\\'")}");`,
      );
    });
    L.push(
      `    impl->${c.name}(static_cast<int64_t>(args[0].getNumber())${c.parameters.map((p) => `, *${p.name}`).join('')}, std::move(promise));`,
    );
    L.push(`  });`);
  }
  L.push(`}`);
  L.push('');
  L.push(`#if defined(BAKE_VIEWS_RUST_HOST)`);
  L.push(`// Rust hosts (Windows): the commands go to the \`extern "C"\` entry points of ${ns}_view_spec.rs, which`);
  L.push(`// post them to the host's main thread. Define BAKE_VIEWS_RUST_HOST in exactly one translation unit`);
  L.push(`// (it defines bake_view_${ns}_install).`);
  L.push(`extern "C" {`);
  for (const c of v.commands)
    L.push(
      `void bake_view_${ns}_${snake(c.name)}(const void *host, int64_t node${c.parameters.map((p) => `, ${abiArg(p).cpp}`).join('')}, bake_js_promise *promise);`,
    );
  L.push(`}`);
  L.push('');
  L.push(`struct RustCommands final : Commands {`);
  L.push(`  RustCommands(const void *host, void (*release)(const void *)) : host(host), release(release) {}`);
  L.push(`  ~RustCommands() override { if (release) release(host); }`);
  for (const c of v.commands) {
    L.push(
      `  void ${c.name}(int64_t node${c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('')}, Promise promise) override {`,
    );
    L.push(
      `    bake_view_${ns}_${snake(c.name)}(host, node${c.parameters.map((p) => `, ${abiArg(p).call}`).join('')}, promise.release());`,
    );
    L.push(`  }`);
  }
  L.push(`  const void *host;`);
  L.push(`  void (*release)(const void *);`);
  L.push(`};`);
  L.push('');
  L.push(`}  // namespace bake::views::${ns}`);
  L.push('');
  L.push(
    `/// Installs the commands on \`engine\`'s runtime (JS thread); \`release(host)\` runs when the runtime drops them.`,
  );
  L.push(`extern "C" bool bake_view_${ns}_install(void *engine, const void *host, void (*release)(const void *)) {`);
  L.push(`  auto impl = std::make_shared<bake::views::${ns}::RustCommands>(host, release);`);
  L.push(`  auto rt = static_cast<facebook::jsi::Runtime *>(bake_engine_jsi(static_cast<bake_engine *>(engine)));`);
  L.push(`  if (!rt) return false;`);
  L.push(`  try {`);
  L.push(`    bake::views::${ns}::install(*rt, impl);`);
  L.push(`    return true;`);
  L.push(`  } catch (...) {`);
  L.push(`    return false;`);
  L.push(`  }`);
  L.push(`}`);
  L.push(`#else`);
  L.push(`}  // namespace bake::views::${ns}`);
  L.push(`#endif`);
  return L.join('\n') + '\n';
}

// --- Android: the kolibri bridge from the JSI host functions to the Kotlin entry points

const jniType = (t: ViewValueType): string =>
  t.kind === 'string' ? 'jstring' : t.kind === 'number' ? 'jdouble' : t.kind === 'boolean' ? 'jboolean' : 'jint';
const jniArg = (t: ViewValueType, x: string): string =>
  t.kind === 'string'
    ? `str_${x}.get()`
    : t.kind === 'number'
      ? x
      : t.kind === 'boolean'
        ? `${x} ? JNI_TRUE : JNI_FALSE`
        : `static_cast<jint>(${x})`;

function cppAndroid(v: ViewSpec, source: string): string {
  const ns = snake(v.name);
  const L = [banner('//', v, source)];
  L.push(`// Android: ${v.name}ViewJSI.h's Commands, implemented by calling the Kotlin entry points`);
  L.push(`// ${v.name}ViewSpec.call<Command>(node, ..., promise) through kolibri (no fbjni, no Java_ functions,`);
  L.push(`// no lookup by name per call: the class and method ids are resolved once). The JS thread makes the`);
  L.push(`// call; Kotlin hops to main once. The app's generated view library (bake native link) installs it`);
  L.push(`// with the engine hook and warms the classes in JNI_OnLoad (a native thread cannot find app classes).`);
  L.push(`#pragma once`);
  L.push(`#include "${v.name}ViewJSI.h"`);
  L.push(
    `#include "BakeNativeViewsAndroid.h"  // kolibri, Bindings, PromisePeer (native/android/bakenative/src/main/cpp)`,
  );
  L.push('');
  L.push(`namespace bake::views::${ns}::android {`);
  L.push('');
  L.push(`using bake::views::android::JBakeNativePromise;`);
  L.push(`using bake::views::android::PromisePeer;`);
  L.push(`namespace kb = expo::kolibri;`);
  L.push('');
  L.push(
    `/// \`com.bakenative.views.generated.${v.name}ViewSpec\` (@CalledFromNative: R8 keeps it and these methods).`,
  );
  L.push(`struct JSpec : kb::JavaClass<JSpec> {`);
  L.push(`  static constexpr std::string_view descriptor = "com/bakenative/views/generated/${v.name}ViewSpec";`);
  for (const c of v.commands) {
    L.push(
      `  static constexpr Method<"call${upperFirst(c.name)}", void(jlong${c.parameters.map((p) => `, ${jniType(p.type)}`).join('')}, kb::UnownedRef<JBakeNativePromise>)> call${upperFirst(c.name)}{};`,
    );
  }
  L.push(`};`);
  L.push('');
  L.push(`class Bridge final : public Commands {`);
  L.push(` public:`);
  L.push(`  Bridge(bake_engine *engine, size_t index) : engine_(engine), index_(index) {}`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('');
    const caps = c.parameters.map((p) => `, ${p.name} = std::move(${p.name})`).join('');
    L.push(`  void ${c.name}(int64_t node${params}, Promise promise) override {`);
    L.push(
      `    bake::views::android::Bindings::shared().call(engine_, index_, promise, [node, promise${caps}](JNIEnv *env, jobject view) {`,
    );
    for (const p of c.parameters.filter((p) => p.type.kind === 'string'))
      L.push(`      auto str_${p.name} = kb::Ref<jstring>::adopt(env, env->NewStringUTF(${p.name}.c_str()));`);
    L.push(`      auto peer = PromisePeer::make(env, promise);`);
    L.push(
      `      JSpec::call${upperFirst(c.name)}(env, view, static_cast<jlong>(node)${c.parameters.map((p) => `, ${jniArg(p.type, p.name)}`).join('')}, kb::UnownedRef<JBakeNativePromise>(peer.get()));`,
    );
    L.push(`    });`);
    L.push(`  }`);
  }
  L.push(``);
  L.push(` private:`);
  L.push(`  bake_engine *engine_;`);
  L.push(`  size_t index_;`);
  L.push(`};`);
  L.push('');
  L.push(`/// JNI_OnLoad (a Java thread): resolves the class and the entry points once.`);
  L.push(`inline void warm(JNIEnv *env) {`);
  L.push(`  JSpec::javaClass(env);`);
  for (const c of v.commands) L.push(`  JSpec::call${upperFirst(c.name)}.id(env);`);
  L.push(`}`);
  L.push('');
  L.push(`/// The engine hook (JS thread, before the bundle runs): native.$views.${v.name}.* for \`engine\`, whose`);
  L.push(`/// root serves the view at \`index\` of the app's views.`);
  L.push(`inline void install(facebook::jsi::Runtime &rt, bake_engine *engine, size_t index) {`);
  L.push(`  ${ns}::install(rt, std::make_shared<Bridge>(engine, index));`);
  L.push(`}`);
  L.push('');
  L.push(`}  // namespace bake::views::${ns}::android`);
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- discovery

/** The views (by name) of the native view tags a bundle's live markup renders (fail-closed.ts
 *  `markupIssues().views`: plans tree-shaking left and something still uses). */
export function usedViews(tags: Iterable<string>, catalog: readonly { tag: string; name: string }[]): string[] {
  const set = new Set(tags);
  return catalog
    .filter((v) => set.has(v.tag))
    .map((v) => v.name)
    .sort();
}

// ---------------------------------------------------------------- catalog (bake build)

const APP_VIEW_TARGETS: Record<string, string[]> = { apple: ['ios', 'mac'], android: ['android'] };

/**
 * Every view an app can use: @bake-native/core's (native-support.json `views`) and the app's own
 * (`<root>/native/views/<Name>.native.ts`, implementations in `native/views/<kebab-name>/<family>`
 * unless overridden by package.json `bakenative.views.<Name>.<family>`).
 * Returns [{ name, tag, signature, file, id, targets, why, instead, build, source }] sorted by name.
 * `support`: the parsed native-support.json; `packageRoot`: @bake-native/core's directory.
 */
export function viewCatalog(
  root: string,
  { support, packageRoot, readFile, listDir, exists }: ViewCatalogOptions,
): ViewCatalogEntry[] {
  const out: ViewCatalogEntry[] = [];
  const seen = new Map<string, string>();
  const add = (v: ViewCatalogEntry) => {
    if (seen.has(v.name))
      throw new ViewSpecError('view-spec', v.file, `view ${v.name} is also declared by ${seen.get(v.name)}`);
    seen.set(v.name, v.file);
    out.push(v);
  };
  for (const [name, entry] of Object.entries<any>(support?.views ?? {})) {
    if (name.startsWith('$')) continue;
    const file = `${packageRoot}/${entry.spec}`;
    const specFile = `@bake-native/core/${entry.spec}`;
    const v = readViewSpec(readFile(file), specFile);
    if (v.name !== name)
      throw new ViewSpecError('view-spec', file, `native-support.json names it ${name}, the spec ${v.name}`);
    if ((entry.element ?? null) !== v.element)
      throw new ViewSpecError(
        'view-spec',
        file,
        `native-support.json gives ${name} element ${entry.element ?? 'none'}, the spec ${v.element ?? 'none'}`,
      );
    add({
      name,
      tag: v.tag,
      signature: v.signature,
      file: specFile,
      id: entry.id ?? `view-${kebab(name)}`,
      targets: ['web', ...(entry.targets ?? [])],
      why: entry.why,
      instead: entry.instead,
      build: entry.build ?? {},
      source: '@bake-native/core',
    });
  }
  const dir = `${root}/native/views`;
  if (exists(dir)) {
    let pkg: Record<string, any> = {};
    try {
      pkg = JSON.parse(readFile(`${root}/package.json`));
    } catch {}
    const impls: Record<string, any> = pkg?.bakenative?.views ?? {};
    for (const f of listDir(dir).filter(isViewSpecFile).sort()) {
      const v = readViewSpec(readFile(`${dir}/${f}`), `native/views/${f}`);
      const impl: Record<string, any> = impls[v.name] ?? {};
      const build: Record<string, { path: string }> = {};
      for (const fam of Object.keys(APP_VIEW_TARGETS)) {
        const path = `native/views/${kebab(v.name)}/${fam}`;
        if (typeof impl[fam] === 'string') build[fam] = { path: impl[fam] };
        else if (exists(`${root}/${path}`)) build[fam] = { path };
      }
      const targets = ['web', ...Object.keys(build).flatMap((fam) => APP_VIEW_TARGETS[fam])];
      add({
        name: v.name,
        tag: v.tag,
        signature: v.signature,
        spec: v,
        file: `native/views/${f}`,
        id: `view-${kebab(v.name)}`,
        targets,
        why: 'the app has no implementation for this target',
        instead: `implement the ${v.name} spec in native/views/${kebab(v.name)}/<family> or set bakenative.views.${v.name} in package.json, or branch on import.meta.env.BAKE_TARGET`,
        build,
        source: 'app',
      });
    }
  }
  return out.sort(byName);
}

/** A native bundle's view findings: each used view the target has no implementation of. */
export function viewIssues(
  used: readonly string[],
  catalog: readonly {
    name: string;
    tag: string;
    id: string;
    file: string;
    targets: readonly string[];
    source?: string;
    why?: string;
    instead?: string;
  }[],
  target: string,
): ViewIssue[] {
  const out: ViewIssue[] = [];
  for (const name of used) {
    const v = catalog.find((x) => x.name === name);
    if (!v || v.targets.includes(target)) continue;
    const windowsApp = target === 'windows' && v.source === 'app';
    const why = windowsApp ? 'the Windows host cannot register app-declared views' : v.why;
    const instead = windowsApp
      ? 'branch on import.meta.env.BAKE_TARGET and render a supported Windows alternative'
      : v.instead;
    out.push({
      id: v.id,
      file: v.file,
      line: 1,
      column: 1,
      subject: name,
      message: `<${v.tag}> (the ${name} view) is not supported on ${target}: ${why}. Instead: ${instead} (${v.id}).`,
    });
  }
  return out;
}

/** `requires.views` of a bundle: { <Name>: <signature> } of the views it uses. */
export function viewRequires(
  used: readonly string[],
  catalog: readonly { name: string; signature: string }[],
): Record<string, string> {
  return Object.fromEntries(used.map((n) => [n, catalog.find((v) => v.name === n)!.signature]));
}
