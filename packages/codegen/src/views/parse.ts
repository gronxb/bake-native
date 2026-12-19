import { fnv1a64 } from '@bake-native/compiler';
import {
  ELEMENT_MEMBERS,
  RESERVED_EVENT,
  RESERVED_PROPS,
  RESERVED_TAG,
  VIEW_KEYWORDS,
  VIEW_SCALARS,
  VIEW_SPEC_FORMAT,
  ViewSpecError,
  byName,
  eventType,
  kebab,
  typeText,
  viewLines,
  type ViewCommand,
  type ViewCommandParam,
  type ViewDeclaredType,
  type ViewEnumType,
  type ViewEvent,
  type ViewProp,
  type ViewRecordField,
  type ViewRecordType,
  type ViewScalarKind,
  type ViewScalarType,
  type ViewSize,
  type ViewSpec,
  type ViewValueType,
} from './types.ts';

const isScalar = (t: string): t is ViewScalarKind => (VIEW_SCALARS as readonly string[]).includes(t);
const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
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
  // `element`: the built-in element the core renders with this view (`<bake-view-video>`).
  // Internal to @bake-native/core: no JS component is generated, the element is the API.
  const element = json.element;
  if (element !== undefined && (typeof element !== 'string' || !/^(?:[a-z]+|bake-[a-z0-9]+(?:-[a-z0-9]+)*)$/.test(element)))
    fail('"element" must be a lowercase tag or bake-* primitive tag (bake-view-video)');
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
  function checkIdent(n: string, where: string) {
    if (VIEW_KEYWORDS.has(n)) fail(`${where}: "${n}" is a keyword in a generated language`, 'view-spec-reserved');
  }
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
            checkIdent(m[1]!, `types.${alias}.${m[1]}`);
            return { name: m[1]!, type: scalarOrEnum(m[2]!, `types.${alias}.${m[1]}`) };
          })
      : [];
    if (new Set(fields.map((f) => f.name)).size !== fields.length) fail(`types.${alias}: a field appears twice`);
    types.set(alias, { kind: 'record', name: alias, fields: fields.sort(byName) });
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
