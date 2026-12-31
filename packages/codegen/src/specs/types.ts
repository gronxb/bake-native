export interface ModuleDoc {
  text: string;
  tags: { tag: string; text: string }[];
}

export type ModuleSpecType =
  | { t: 'string' | 'number' | 'int' | 'boolean' | 'unknown' | 'void' }
  | { t: 'nullable' | 'array' | 'map'; of: ModuleSpecType }
  | { t: 'record' | 'enum' | 'union'; name: string };

export interface ModuleSpecField {
  name: string;
  type: ModuleSpecType;
  optional: boolean;
  doc: string;
}

export interface ModuleSpecRecord {
  name: string;
  fields: ModuleSpecField[];
  doc: string;
}

export interface ModuleSpecEnum {
  name: string;
  values: string[];
  doc: string;
}

export interface ModuleSpecUnionCase {
  value: string;
  fields: ModuleSpecField[];
  doc: string;
}

export interface ModuleSpecUnion {
  name: string;
  tag: string;
  cases: ModuleSpecUnionCase[];
  doc: string;
}

export interface ModuleSpecParam {
  name: string;
  type: ModuleSpecType;
  optional: boolean;
}

export interface ModuleSpecMember {
  name: string;
  kind: 'function' | 'asyncFunction' | 'constant' | 'event';
  params: ModuleSpecParam[];
  returns: ModuleSpecType;
  doc: string;
  throws: string[];
  permissions?: string[];
}

export interface ModuleSpec {
  name: string;
  doc: string;
  throws: string[];
  permissions?: string[];
  unsupported?: 'throw' | 'noop';
  nullIfMissing?: string[];
  members: ModuleSpecMember[];
  records: ModuleSpecRecord[];
  enums: ModuleSpecEnum[];
  unions: ModuleSpecUnion[];
}

export interface SpecFs {
  read: (f: string) => string;
  exists: (f: string) => boolean;
  list: (d: string) => string[];
  write: (f: string, t: string) => void;
  join: (...paths: string[]) => string;
  dirname: (p: string) => string;
  rel: (f: string) => string;
}

export class ModuleSpecError extends Error {
  code: string;
  file: string;
  line: number;
  constructor(file: string, line: number, message: string) {
    super(`${file}${line ? `:${line}` : ''}: ${message}`);
    this.code = 'module-spec';
    this.file = file;
    this.line = line;
  }
}

export const SWIFT_KEYWORDS = new Set([
  'associatedtype',
  'class',
  'deinit',
  'enum',
  'extension',
  'fileprivate',
  'func',
  'import',
  'init',
  'inout',
  'internal',
  'let',
  'open',
  'operator',
  'private',
  'protocol',
  'public',
  'rethrows',
  'static',
  'struct',
  'subscript',
  'typealias',
  'var',
  'break',
  'case',
  'continue',
  'default',
  'defer',
  'do',
  'else',
  'fallthrough',
  'for',
  'guard',
  'if',
  'in',
  'repeat',
  'return',
  'switch',
  'where',
  'while',
  'as',
  'catch',
  'false',
  'is',
  'nil',
  'super',
  'self',
  'Self',
  'throw',
  'throws',
  'true',
  'try',
  'Type',
  'Any',
  'some',
  'any',
]);

export const KOTLIN_KEYWORDS = new Set([
  'as',
  'break',
  'class',
  'continue',
  'do',
  'else',
  'false',
  'for',
  'fun',
  'if',
  'in',
  'interface',
  'is',
  'null',
  'object',
  'package',
  'return',
  'super',
  'this',
  'throw',
  'true',
  'try',
  'typealias',
  'typeof',
  'val',
  'var',
  'when',
  'while',
]);

export const RUST_KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'const',
  'continue',
  'crate',
  'dyn',
  'else',
  'enum',
  'extern',
  'false',
  'fn',
  'for',
  'if',
  'impl',
  'in',
  'let',
  'loop',
  'match',
  'mod',
  'move',
  'mut',
  'pub',
  'ref',
  'return',
  'self',
  'Self',
  'static',
  'struct',
  'super',
  'trait',
  'true',
  'type',
  'unsafe',
  'use',
  'where',
  'while',
  'yield',
  'box',
  'try',
  'gen',
]);

/** Member names the glue itself uses on every side. */
export const RESERVED_MEMBERS = new Set([
  'then',
  'toJSON',
  'name',
  'context',
  'definition',
  'bakeNativeMembers',
  'members',
  'invoke',
  'invokeAsync',
  'constructor',
  'new',
]);

export const MODULE_NAME = /^[A-Z][A-Za-z0-9]*$/;
export const MEMBER_NAME = /^[a-z][A-Za-z0-9]*$/;
export const SPEC_PACKAGES = new Set(['@bake-native/core', '@bake-native/octane', '@bake-native/react']);

export function specImportProblem(source: string): string | undefined {
  if (SPEC_PACKAGES.has(source)) return;
  if (source === /* bake-legacy-name */ 'octapus-js/native') {
    return "This spec uses the previous native API. For a registry module, run `bake module upgrade <module>`. For an app-owned spec, import its types from '@bake-native/core' and update its module declaration.";
  }
  return "Import spec types from '@bake-native/core' or your BakeNative renderer package. A native spec is self-contained.";
}

export function readDoc(value: string): ModuleDoc {
  const lines = value
    .replace(/^\*/, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*? ?/, '').trimEnd());
  const text: string[] = [];
  const tags: { tag: string; text: string }[] = [];
  for (const l of lines) {
    const m = /^@(\w+)\s*(.*)$/.exec(l.trim());
    if (m) tags.push({ tag: m[1]!, text: m[2]! });
    else if (tags.length && l.trim()) tags[tags.length - 1]!.text += ` ${l.trim()}`;
    else if (!tags.length) text.push(l);
  }
  return { text: text.join('\n').trim(), tags };
}

export const lcFirst = (s: string): string => s[0]!.toLowerCase() + s.slice(1);
export const kebabName = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
export const ucFirst = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
export const snake = (s: string): string =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();

/** An enum value as an identifier's words: 'not-determined' -> ['not', 'determined']. */
const words = (v: string): string[] =>
  v
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);

export const camel = (v: string): string => {
  const w = words(v);
  const s = w.map((x, i) => (i ? ucFirst(x.toLowerCase()) : x.toLowerCase())).join('');
  return /^[0-9]/.test(s) || !s ? `v${s}` : s;
};

export const upperSnake = (v: string): string => {
  const s = words(v)
    .map((x) => x.toUpperCase())
    .join('_');
  return /^[0-9]/.test(s) || !s ? `V${s}` : s;
};

export const upperCamel = (v: string): string => {
  const s = words(v)
    .map((x) => ucFirst(x.toLowerCase()))
    .join('');
  return /^[0-9]/.test(s) || !s ? `V${s}` : s;
};

export const q = (s: string): string => JSON.stringify(s);

export function enumCases(
  e: ModuleSpecEnum,
  ident: (s: string) => string,
  lang: string,
): { raw: string; id: string }[] {
  const out = e.values.map((v) => ({ raw: v, id: ident(v) }));
  const ids = new Set<string>();
  for (const c of out) {
    if (ids.has(c.id))
      throw new ModuleSpecError(
        e.name,
        0,
        `${e.name}: '${c.raw}' gives the same ${lang} case as another value (${c.id})`,
      );
    ids.add(c.id);
  }
  return out;
}

export function specHeader(c: string, source: string): string {
  return (
    `${c} Generated by \`bake native gen\` from ${source}. Do not edit: change the spec and build again.\n` +
    `${c} docs/design/native-module-specs.md\n`
  );
}

export const docLines = (indent: string, prefix: string, text: string, extra: string[] = []): string => {
  const lines = [...(text ? text.split('\n') : []), ...extra];
  return lines.map((l) => `${indent}${prefix}${l ? ` ${l}` : ''}\n`).join('');
};

/** An optional `unknown` field (`x?: unknown`) may be left out: `BakeNativeAny?` / `OptionalAny`. */
export const optionalUnknown = (f: ModuleSpecField): boolean => f.optional && f.type.t === 'unknown';

/** Does a type hold `unknown` anywhere (no Equatable / Sendable records then)? */
export function holdsUnknown(spec: ModuleSpec, t: ModuleSpecType, seen = new Set<string>()): boolean {
  if (t.t === 'unknown') return true;
  if ('of' in t) return holdsUnknown(spec, t.of, seen);
  if (t.t === 'record' && !seen.has(t.name)) {
    seen.add(t.name);
    return spec.records.find((r) => r.name === t.name)!.fields.some((f) => holdsUnknown(spec, f.type, seen));
  }
  if (t.t === 'union' && !seen.has(t.name)) {
    seen.add(t.name);
    return spec.unions
      .find((u) => u.name === t.name)!
      .cases.some((c) => c.fields.some((f) => holdsUnknown(spec, f.type, seen)));
  }
  return false;
}
