// Native module specs (docs/design/native-module-specs.md). A module is declared once, in
// `<Name>.native.ts`, as a TypeScript interface that extends `NativeModule`; this file reads the
// spec and generates, deterministically:
//
//   <Name>Spec.swift     Swift: records, enums, `protocol <Name>Spec` and the glue (an extension)
//   <Name>Spec.kt        Kotlin: data classes, enums, `abstract class <Name>Spec` and the glue
//   <snake>_spec.rs      Rust: records, enums, `trait <Name>Spec` and the glue (`<snake>_module`)
//   <Name>.d.ts          the module's member types (for `native.<Name>`), and its schema entry
//
// The spec is the only source: the author implements the contract as a plain class, and the glue
// (conversion, thread hops, promise settling, errors) is regenerated on every build. The schema
// strings are the hosts' (`native-modules.json`) character for character: they feed the member
// signature hashes of OTA compatibility.
//
// Errors are fail-closed and carry a code: `module-spec` (malformed or unsupported), with the
// file and line.

import { parseSync } from '@bake-native/compiler';
import { appModuleNames } from '@bake-native/compiler';
import { appModules } from './registry.ts';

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

const SWIFT_KEYWORDS = new Set([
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
const KOTLIN_KEYWORDS = new Set([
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
const RUST_KEYWORDS = new Set([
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
const RESERVED_MEMBERS = new Set([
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
const MODULE_NAME = /^[A-Z][A-Za-z0-9]*$/;
const MEMBER_NAME = /^[a-z][A-Za-z0-9]*$/;

const SPEC_PACKAGES = new Set(['@bake-native/core', '@bake-native/octane', '@bake-native/react']);
export function specImportProblem(source: string): string | undefined {
  if (SPEC_PACKAGES.has(source)) return;
  if (source === /* bake-legacy-name */ 'octapus-js/native') {
    return "This spec uses the previous native API. For a registry module, run `bake module upgrade <module>`. For an app-owned spec, import its types from '@bake-native/core' and update its module declaration.";
  }
  return "Import spec types from '@bake-native/core' or your BakeNative renderer package. A native spec is self-contained.";
}

// ---------------------------------------------------------------- parsing

/**
 * Parses a `<Name>.native.ts` spec. Returns
 * `{ name, doc, throws, members: [{ name, kind, params, returns, doc, throws }], records, enums }`
 * (`kind`: function, asyncFunction, constant or event; an event's `returns` is the type of its
 * values: `onX(listener: (value: T) => void): Unsubscribe`)
 * where types are `{ t: 'string'|'number'|'int'|'boolean'|'unknown'|'void' }`,
 * `{ t: 'nullable'|'array'|'map', of }` or `{ t: 'record'|'enum'|'union', name }`. A union is a
 * tagged union of object types: `{ name, tag, doc, cases: [{ value, fields, doc }] }`, `tag` the
 * one field that is a string literal in every case.
 */
export function parseModuleSpec(text: string, file = '<spec>'): ModuleSpec {
  const { program, comments, errors } = parseSync(file.endsWith('.ts') ? file : `${file}.ts`, text, {
    lang: 'ts',
  }) as any;
  const lineOf = (pos: number): number => text.slice(0, pos).split('\n').length;
  if (errors?.length)
    throw new ModuleSpecError(
      file,
      errors[0].labels?.[0] ? lineOf(errors[0].labels[0].start) : 0,
      `not valid TypeScript: ${errors[0].message}`,
    );
  function fail(node: any, message: string): never {
    throw new ModuleSpecError(file, node ? lineOf(node.start) : 0, message);
  }

  // JSDoc: the block comment that ends right before a node (only whitespace between).
  const docs: any = comments.filter((c: any) => c.type === 'Block' && c.value.startsWith('*'));
  const docOf = (node: any): ModuleDoc => {
    const c = docs.findLast(
      (d: any) => d.end <= node.start && /^\s*$/.test(text.slice(d.end, node.start).replace(/export\s*$/, '')),
    );
    return c ? readDoc(c.value) : { text: '', tags: [] };
  };

  const records = new Map<string, { d: any; doc: ModuleDoc }>();
  const enums = new Map<string, ModuleSpecEnum>();
  const unions = new Map<string, { d: any; doc: ModuleDoc; cases: any[] }>();
  const modules: { d: any; doc: ModuleDoc }[] = [];
  const bindings: {
    d: any;
    name: string;
    typeName: string;
    argName: string;
    unsupported?: 'throw' | 'noop';
  }[] = [];
  const unwrapTs = (node: any): any => {
    let cur = node;
    while (
      cur &&
      (cur.type === 'ParenthesizedExpression' ||
        cur.type === 'TSAsExpression' ||
        cur.type === 'TSSatisfiesExpression' ||
        cur.type === 'TSNonNullExpression')
    ) {
      cur = cur.expression;
    }
    return cur;
  };
  const stringLit = (node: any): string | null => {
    const n = unwrapTs(node);
    if (n?.type === 'Literal' && typeof n.value === 'string') return n.value;
    if (n?.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0]?.value?.cooked ?? null;
    return null;
  };
  const propName = (p: any): string | null => {
    if (p.computed) return null;
    if (p.key?.type === 'Identifier') return p.key.name;
    return stringLit(p.key);
  };
  const declared = (n: string): boolean => records.has(n) || enums.has(n) || unions.has(n);
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      const problem = specImportProblem(stmt.source.value);
      if (problem) fail(stmt, problem);
      continue;
    }
    // `declare module '@bake-native/core' { interface NativeModules { X: X } }`: types native.X for
    // the app; not part of the contract.
    if (stmt.type === 'TSModuleDeclaration' && SPEC_PACKAGES.has(stmt.id?.value)) {
      const body: any[] = stmt.body?.body ?? [];
      const ok = body.every((d: any) => d.type === 'TSInterfaceDeclaration' && d.id.name === 'NativeModules');
      if (!ok) fail(stmt, "declare module '@bake-native/core' may only add the module to interface NativeModules");
      continue;
    }
    if (stmt.type !== 'ExportNamedDeclaration' || !stmt.declaration)
      fail(stmt, 'a spec holds only exported interfaces, string unions and tagged unions');
    const d = stmt.declaration;
    const doc = docOf(stmt);
    if (d.type === 'TSInterfaceDeclaration') {
      if (d.typeParameters) fail(d, `${d.id.name}: generic interfaces are not supported`);
      const ext = d.extends ?? [];
      if (ext.length === 1 && ext[0].expression?.name === 'NativeModule') modules.push({ d, doc });
      else if (ext.length)
        fail(d, `${d.id.name}: only the module extends something (NativeModule); a record is a plain interface`);
      else {
        if (declared(d.id.name)) fail(d, `${d.id.name} is declared twice`);
        records.set(d.id.name, { d, doc });
      }
    } else if (d.type === 'TSTypeAliasDeclaration') {
      const u = d.typeAnnotation;
      const lits: any[] = u.type === 'TSUnionType' ? u.types : [u];
      if (d.typeParameters) fail(d, `${d.id.name}: generic types are not supported`);
      // A tagged union: object types that share one string-literal field (its tag).
      if (lits.some((l: any) => l.type === 'TSTypeLiteral')) {
        if (lits.length < 2) fail(d, `${d.id.name}: one object type is a record: declare it as an exported interface`);
        const named = lits.find((l: any) => l.type !== 'TSTypeLiteral');
        if (named)
          fail(
            named,
            `${d.id.name}: every case of a tagged union is an object type written in place ({ type: 'a'; x: number } | { type: 'b' }), not ${named.type === 'TSTypeReference' ? (named.typeName?.name ?? 'a reference') : named.type.replace(/^TS/, '')}`,
          );
        if (declared(d.id.name)) fail(d, `${d.id.name} is declared twice`);
        unions.set(d.id.name, { d, doc, cases: lits });
        continue;
      }
      if (!lits.every((l: any) => l.type === 'TSLiteralType' && typeof l.literal.value === 'string')) {
        fail(
          d,
          `${d.id.name}: a type alias is a union of string literals ('a' | 'b'), the spec's enums, or a tagged union of object types ({ type: 'a'; x: number } | { type: 'b' })`,
        );
      }
      if (declared(d.id.name)) fail(d, `${d.id.name} is declared twice`);
      const values: string[] = lits.map((l: any) => l.literal.value);
      if (new Set(values).size !== values.length) fail(d, `${d.id.name}: a value is listed twice`);
      enums.set(d.id.name, { name: d.id.name, values, doc: doc.text });
    } else if (d.type === 'VariableDeclaration') {
      // `export const <Name> = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<<Name>>('<Name>');`:
      // lets apps import the module directly from its spec (`import { Clipboard } from '../native/clipboard/Clipboard.native'`).
      const decl = d.declarations.length === 1 ? d.declarations[0] : null;
      const init = decl?.init;
      const callee = init?.type === 'CallExpression' ? init.callee : null;
      const isRegistryCall =
        callee?.type === 'MemberExpression' &&
        !callee.computed &&
        callee.object?.type === 'Identifier' &&
        callee.object.name === 'NativeModuleRegistry' &&
        callee.property?.type === 'Identifier';
      if (d.declare || isRegistryCall) {
        if (d.declare) {
          fail(
            d,
            'ambient `export declare const` bindings were replaced: write `export const <Name> = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<<Name>>(\'<Name>\');`',
          );
        }
        const method = callee.property.name;
        if (method !== 'getEnforcing') {
          fail(
            d,
            'a spec binding must use `NativeModuleRegistry.getEnforcing<<Name>>(\'<Name>\')` (top-level `get()` runs during first-screen baking; call `NativeModuleRegistry.get` inside a handler or effect instead)',
          );
        }
        const typeParam = init.typeArguments?.params?.length === 1 ? init.typeArguments.params[0] : null;
        const typeRef = typeParam ?? decl.id?.typeAnnotation?.typeAnnotation ?? null;
        const typeName =
          typeRef?.type === 'TSTypeReference' && typeRef.typeName?.type === 'Identifier' && !typeRef.typeArguments
            ? typeRef.typeName.name
            : null;
        const argCount = init.arguments?.length ?? 0;
        const arg0 = argCount >= 1 && argCount <= 2 ? init.arguments[0] : null;
        const argName = stringLit(arg0);
        if (d.kind !== 'const' || !decl || decl.id?.type !== 'Identifier' || !typeName || !argName) {
          fail(
            d,
            "a spec may only bind the module as `export const <Name> = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<<Name>>('<Name>'[, { unsupported: 'throw' | 'noop' }]);`",
          );
        }
        let unsupported: 'throw' | 'noop' | undefined;
        if (argCount === 2) {
          const opts = unwrapTs(init.arguments[1]);
          if (opts?.type !== 'ObjectExpression') {
            fail(
              init.arguments[1],
              "getEnforcing options must be an object literal `{ unsupported: 'throw' | 'noop' }`",
            );
          }
          for (const prop of opts.properties ?? []) {
            if (prop.type !== 'Property' || prop.kind !== 'init') {
              fail(prop, "getEnforcing options only supports `{ unsupported: 'throw' | 'noop' }`");
            }
            const key = propName(prop);
            if (key !== 'unsupported') {
              fail(prop, `unknown getEnforcing option "${key ?? ''}" (only "unsupported" is supported)`);
            }
            const val = stringLit(prop.value);
            if (val !== 'throw' && val !== 'noop') {
              fail(prop.value, "getEnforcing option `unsupported` must be `'throw'` or `'noop'`");
            }
            unsupported = val;
          }
        }
        bindings.push({ d, name: decl.id.name, typeName, argName, unsupported });
      } else {
        fail(
          d,
          'a spec holds only exported interfaces, string unions and tagged unions (no classes, functions or values)',
        );
      }
    } else {
      fail(
        d,
        'a spec holds only exported interfaces, string unions and tagged unions (no classes, functions or values)',
      );
    }
  }
  if (modules.length !== 1)
    fail(
      modules[1]?.d ?? null,
      `a spec declares exactly one module (an interface that extends NativeModule), found ${modules.length}`,
    );
  const { d: mod, doc: modDoc } = modules[0];
  const name: string = mod.id.name;
  if (!MODULE_NAME.test(name)) fail(mod, `module ${name}: use an UpperCamelCase name`);
  if (bindings.length > 1)
    fail(
      bindings[1].d,
      `a spec declares at most one module binding (\`export const ${name} = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<${name}>('${name}');\`)`,
    );
  if (
    bindings.length === 1 &&
    (bindings[0].name !== name || bindings[0].typeName !== name || bindings[0].argName !== name)
  ) {
    fail(
      bindings[0].d,
      `module binding must match the module interface: write \`export const ${name} = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<${name}>('${name}');\``,
    );
  }
  const base = file.replace(/\\/g, '/').split('/').pop() ?? '';
  if (base.endsWith('.native.ts') && base !== `${name}.native.ts`)
    fail(mod, `the module is ${name}, so the file is ${name}.native.ts (not ${base})`);
  if (declared(name)) fail(mod, `${name} is both the module and a type`);

  const type = (node: any, where: string, { ret = false } = {}): ModuleSpecType => {
    switch (node.type) {
      case 'TSStringKeyword':
        return { t: 'string' };
      case 'TSNumberKeyword':
        return { t: 'number' };
      case 'TSBooleanKeyword':
        return { t: 'boolean' };
      case 'TSUnknownKeyword':
        return { t: 'unknown' };
      case 'TSVoidKeyword':
        if (!ret) fail(node, `${where}: void is only a return type`);
        return { t: 'void' };
      case 'TSAnyKeyword':
        return fail(node, `${where}: use unknown instead of any`);
      case 'TSUndefinedKeyword':
        return fail(node, `${where}: use T | null (or an optional p?: T) instead of undefined`);
      case 'TSArrayType':
        return { t: 'array', of: type(node.elementType, where) };
      case 'TSFunctionType':
        return fail(
          node,
          `${where}: a function type is only an event's listener: onX(listener: (value: T) => void): Unsubscribe`,
        );
      case 'TSTypeLiteral':
        return fail(
          node,
          `${where}: name the object type: declare it as an exported interface (a record) or an exported tagged union`,
        );
      case 'TSLiteralType':
        return fail(
          node,
          `${where}: a literal type is only an enum's value (export type E = 'a' | 'b') or the tag of a tagged union`,
        );
      case 'TSUnionType': {
        const rest: any[] = node.types.filter((t: any) => t.type !== 'TSNullKeyword');
        if (rest.length === node.types.length) {
          if (node.types.every((t: any) => t.type === 'TSLiteralType'))
            fail(
              node,
              `${where}: name the union: export type X = ${node.types.map((t: any) => t.literal.raw).join(' | ')}`,
            );
          if (node.types.every((t: any) => t.type === 'TSTypeLiteral'))
            fail(node, `${where}: name the tagged union: export type X = { type: 'a'; ... } | { type: 'b'; ... }`);
          fail(node, `${where}: unions are only T | null (and named string or tagged unions)`);
        }
        if (rest.length !== 1) fail(node, `${where}: unions are only T | null`);
        const of = type(rest[0], where);
        if (of.t === 'nullable' || of.t === 'unknown') return of;
        return { t: 'nullable', of };
      }
      case 'TSTypeReference': {
        const n: string | undefined = node.typeName?.name;
        const args: any[] = node.typeArguments?.params ?? [];
        if (n === 'Int' && !args.length) return { t: 'int' };
        if (n === 'Array' && args.length === 1) return { t: 'array', of: type(args[0], where) };
        if (n === 'Record' && args.length === 2) {
          if (args[0].type !== 'TSStringKeyword') fail(node, `${where}: Record keys are strings (Record<string, T>)`);
          return { t: 'map', of: type(args[1], where) };
        }
        if (n === 'Promise') fail(node, `${where}: Promise is only a method's return type`);
        if (n === 'ArrayBuffer' || /Array$/.test(n ?? ''))
          fail(node, `${where}: ${n} is not supported yet (only JSON-like values cross)`);
        if (n && records.has(n) && !args.length) return { t: 'record', name: n };
        if (n && enums.has(n) && !args.length) return { t: 'enum', name: n };
        if (n && unions.has(n) && !args.length) return { t: 'union', name: n };
        if (n === name)
          fail(node, `${where}: a module cannot return a module instance (no HybridObject-style instances yet)`);
        return fail(
          node,
          `${where}: unknown type ${n} (declare it in this spec as an exported interface, string union or tagged union)`,
        );
      }
      default:
        return fail(
          node,
          `${where}: this type cannot cross to JS (${node.type.replace(/^TS/, '')}); use string, number, Int, boolean, unknown, T[], Record<string, T>, T | null, a record, a string union or a tagged union`,
        );
    }
  };

  const plainField = (owner: string, m: any, keywords = true): string => {
    if (m.type !== 'TSPropertySignature' || m.computed || m.key.type !== 'Identifier')
      fail(m, `${owner}: a record has only plain fields (name: type)`);
    const f: string = m.key.name;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(f)) fail(m, `${owner}.${f}: not an identifier`);
    if (!m.typeAnnotation) fail(m, `${owner}.${f}: give the field a type`);
    if (!keywords) return f;
    if (SWIFT_KEYWORDS.has(f) || KOTLIN_KEYWORDS.has(f) || RUST_KEYWORDS.has(f))
      fail(m, `${owner}.${f}: "${f}" is a keyword in a generated language`);
    return f;
  };
  const readField = (owner: string, m: any): ModuleSpecField => {
    const f = plainField(owner, m);
    let t = type(m.typeAnnotation.typeAnnotation, `${owner}.${f}`);
    if (m.optional && t.t !== 'nullable' && t.t !== 'unknown') t = { t: 'nullable', of: t };
    // A field that may be null may also be left out (`f?: T | null`): what every host's records
    // write (Swift Codable, Kotlin, Rust Option).
    return { name: f, type: t, optional: !!m.optional || t.t === 'nullable', doc: docOf(m).text };
  };

  // Records first (members refer to them).
  const outRecords: ModuleSpecRecord[] = [];
  for (const [rname, { d, doc }] of records) {
    if (!MODULE_NAME.test(rname)) fail(d, `record ${rname}: use an UpperCamelCase name`);
    outRecords.push({ name: rname, fields: d.body.body.map((m: any) => readField(rname, m)), doc: doc.text });
  }

  // Tagged unions: the tag is the one field that is a string literal in every case; each case is
  // a record of the other fields. Values cross as one object: the tag and the case's fields.
  const outUnions: ModuleSpecUnion[] = [];
  const literal = (m: any): string | undefined => {
    const a = m.type === 'TSPropertySignature' ? m.typeAnnotation?.typeAnnotation : null;
    return a?.type === 'TSLiteralType' && typeof a.literal.value === 'string' ? a.literal.value : undefined;
  };
  for (const [uname, { d, doc, cases }] of unions) {
    if (!MODULE_NAME.test(uname)) fail(d, `tagged union ${uname}: use an UpperCamelCase name`);
    // The tag is no field of a generated type (`type` is a Rust keyword), only a key of the value.
    for (const c of cases) for (const m of c.members) plainField(uname, m, false);
    const named = (c: any, k: string): any => c.members.find((m: any) => m.key.name === k);
    const tags: string[] = cases[0].members
      .filter((m: any) => literal(m) !== undefined)
      .map((m: any) => m.key.name)
      .filter((k: string) => cases.every((c: any) => named(c, k) && literal(named(c, k)) !== undefined));
    if (!tags.length)
      fail(
        d,
        `${uname}: a tagged union needs one field that is a string literal in every case, its tag ({ type: 'a'; ... } | { type: 'b'; ... })`,
      );
    if (tags.length > 1)
      fail(
        d,
        `${uname}: ${tags.join(' and ')} are string literals in every case; a tagged union has one tag: make the others enums (export type E = 'a' | 'b')`,
      );
    const tag = tags[0];
    const seenValues = new Set<string>();
    const outCases: ModuleSpecUnionCase[] = cases.map((c: any) => {
      const t = named(c, tag);
      if (t.optional) fail(t, `${uname}.${tag}: the tag is in every case: remove the ?`);
      const value = literal(t)!;
      if (seenValues.has(value))
        fail(t, `${uname}: two cases have the tag ${tag}: '${value}'; each case has its own value`);
      seenValues.add(value);
      return {
        value,
        fields: c.members.filter((m: any) => m !== t).map((m: any) => readField(`${uname}.${value}`, m)),
        doc: docOf(c).text,
      };
    });
    // The generated case names: no two the same, none a name the generated type has itself.
    const langChecks: [string, (v: string) => string, string[]][] = [
      ['Swift', camel, ['fromJS', 'toJS', 'typeScript', 'isOptional', 'tag']],
      ['Kotlin', upperCamel, ['Companion']],
      ['Rust', upperCamel, []],
    ];
    for (const [lang, ident, reserved] of langChecks) {
      const ids = new Map<string, string>();
      for (const c of outCases) {
        const id = ident(c.value);
        if (reserved.includes(id))
          fail(
            d,
            `${uname}: '${c.value}' gives the ${lang} case ${id}, a name the generated code uses; choose another tag value`,
          );
        if (ids.has(id)) fail(d, `${uname}: '${c.value}' and '${ids.get(id)}' give the same ${lang} case (${id})`);
        ids.set(id, c.value);
      }
    }
    // Kotlin nests a class per case in the sealed interface, and Swift a `Tag` enum in the union:
    // a nested name would hide the spec's type of that name inside the union.
    if (declared('Tag'))
      fail(
        d,
        `${uname}: a spec with a tagged union cannot declare a type named Tag (the Swift union's nested tag enum); rename it`,
      );
    for (const c of outCases) {
      const cls = upperCamel(c.value);
      if (declared(cls) || cls === name)
        fail(
          d,
          `${uname}: '${c.value}' gives the Kotlin case class ${cls}, which would hide the spec's ${cls} inside the union; choose another tag value or rename the type`,
        );
    }
    outUnions.push({ name: uname, tag, cases: outCases, doc: doc.text });
  }

  // Threads belong to the implementation, in its own language (Swift @MainActor, Kotlin
  // withContext(Dispatchers.Main), ...): the spec says only what JS sees.
  const noUi = (node: any, doc: ModuleDoc) => {
    if (doc.tags.some((t) => t.tag === 'ui'))
      fail(
        node,
        "@ui is gone: the spec says only sync or async (Promise); choose the thread in the implementation (Swift @MainActor, Kotlin withContext(Dispatchers.Main), Rust the host's UI dispatch)",
      );
  };
  const PERMISSION_NAME = /^[a-z][a-zA-Z0-9_-]*$/;
  const readPermissions = (node: any, doc: ModuleDoc, where: string): string[] => {
    const out = new Set<string>();
    for (const t of doc.tags) {
      if (t.tag !== 'permission') continue;
      const perm = t.text.trim().split(/\s+/)[0] ?? '';
      if (!PERMISSION_NAME.test(perm))
        fail(node, `${where}: @permission "${t.text.trim()}" must name a permission (for example @permission camera)`);
      out.add(perm);
    }
    return [...out].sort();
  };
  noUi(mod, modDoc);
  const modPermissions = readPermissions(mod, modDoc, name);
  const members: ModuleSpecMember[] = [];
  const seen = new Set<string>();
  for (const m of mod.body.body) {
    const key: string | undefined = m.key?.name;
    if (!key || m.computed) fail(m, `${name}: members have plain names`);
    if (seen.has(key)) fail(m, `${name}.${key} is declared twice (no overloads)`);
    seen.add(key);
    if (!MEMBER_NAME.test(key)) fail(m, `${name}.${key}: use a lowerCamelCase name`);
    if (RESERVED_MEMBERS.has(key)) fail(m, `${name}.${key}: "${key}" is used by the generated code`);
    if (['self', 'Self', 'super', 'crate', 'init', 'deinit', 'subscript'].includes(key))
      fail(m, `${name}.${key}: "${key}" cannot name a method in a generated language`);
    const doc = docOf(m);
    noUi(m, doc);
    const throws = doc.tags.filter((t) => t.tag === 'throws').map((t) => t.text);
    const memberPermissions = readPermissions(m, doc, `${name}.${key}`);
    const permField = memberPermissions.length ? { permissions: memberPermissions } : {};
    if (m.type === 'TSPropertySignature') {
      if (!m.readonly)
        fail(
          m,
          `${name}.${key}: a module property is a constant: mark it readonly (a module has no JS-visible state; use methods)`,
        );
      if (m.optional) fail(m, `${name}.${key}: a constant is not optional; use T | null`);
      if (!m.typeAnnotation) fail(m, `${name}.${key}: give the constant a type`);
      const t = type(m.typeAnnotation.typeAnnotation, `${name}.${key}`);
      members.push({ name: key, kind: 'constant', params: [], returns: t, doc: doc.text, throws, ...permField });
      continue;
    }
    if (m.type !== 'TSMethodSignature' || m.kind !== 'method')
      fail(m, `${name}.${key}: a member is a method or a readonly constant`);
    if (m.typeParameters) fail(m, `${name}.${key}: generic methods are not supported`);
    const listenerType = (p: any): any =>
      (p?.type === 'TSParameterProperty' ? p.parameter : p)?.typeAnnotation?.typeAnnotation;
    const isEvent = /^on[A-Z]/.test(key);
    if (!isEvent && m.params.some((p: any) => listenerType(p)?.type === 'TSFunctionType')) {
      fail(
        m,
        `${name}.${key}: a member that takes a listener is an event: name it on<Something> (onChange), as onX(listener: (value: T) => void): Unsubscribe`,
      );
    }
    if (isEvent) {
      // onX(listener: (value: T) => void): Unsubscribe: native -> JS values, delivered as the host
      // event `<Module>.onX`; JS may subscribe many times, the native source runs once.
      const shape = `${name}.${key}: an event is onX(listener: (value: T) => void): Unsubscribe (or a listener without a value)`;
      if (m.params.length !== 1) fail(m, shape);
      const fn = listenerType(m.params[0]);
      if (fn?.type !== 'TSFunctionType') fail(m, shape);
      if (fn.returnType?.typeAnnotation?.type !== 'TSVoidKeyword')
        fail(fn, `${name}.${key}: the listener returns void`);
      if (fn.params.length > 1) fail(fn, `${name}.${key}: the listener takes one value (pass a record for more)`);
      const r = m.returnType?.typeAnnotation;
      const unsubscribe =
        (r?.type === 'TSTypeReference' && r.typeName?.name === 'Unsubscribe' && !r.typeArguments) ||
        (r?.type === 'TSFunctionType' && !r.params.length && r.returnType?.typeAnnotation?.type === 'TSVoidKeyword');
      if (!unsubscribe)
        fail(m, `${name}.${key}: an event returns Unsubscribe (import type { Unsubscribe } from '@bake-native/core')`);
      let returns: ModuleSpecType = { t: 'void' };
      if (fn.params.length) {
        const v = fn.params[0];
        if (v.type !== 'Identifier' || !v.typeAnnotation)
          fail(v, `${name}.${key}: give the listener's value a name and a type`);
        if (v.optional) fail(v, `${name}.${key}: the listener's value is not optional; use T | null`);
        returns = type(v.typeAnnotation.typeAnnotation, `${name}.${key}(value)`);
      }
      members.push({ name: key, kind: 'event', params: [], returns, doc: doc.text, throws, ...permField });
      continue;
    }
    if (!m.returnType) fail(m, `${name}.${key}: give the method a return type (void, a type, or Promise<T>)`);
    const params: ModuleSpecParam[] = [];
    let sawOptional = false;
    for (const p of m.params) {
      const pnode = p.type === 'TSParameterProperty' ? p.parameter : p;
      if (pnode.type !== 'Identifier') fail(p, `${name}.${key}: parameters are plain names (no destructuring or rest)`);
      const pn: string = pnode.name;
      if (['args', 'jsArgs', 'jsValue', 'promise', 'module', 'definition', 'self', 'this', 'it'].includes(pn))
        fail(p, `${name}.${key}(${pn}): "${pn}" is a name the generated code uses`);
      if (!pnode.typeAnnotation) fail(p, `${name}.${key}(${pn}): give the parameter a type`);
      let t = type(pnode.typeAnnotation.typeAnnotation, `${name}.${key}(${pn})`);
      const optional = !!pnode.optional || t.t === 'nullable';
      if (pnode.optional && t.t !== 'nullable' && t.t !== 'unknown') t = { t: 'nullable', of: t };
      if (sawOptional && !optional)
        fail(p, `${name}.${key}(${pn}): a required parameter cannot follow an optional one`);
      sawOptional ||= optional;
      params.push({ name: pn, type: t, optional });
    }
    if (params.length > 3) fail(m, `${name}.${key}: at most 3 parameters; pass a record for more`);
    const r = m.returnType.typeAnnotation;
    let kind: 'function' | 'asyncFunction' = 'function';
    let returns: ModuleSpecType;
    if (r.type === 'TSTypeReference' && r.typeName?.name === 'Promise') {
      kind = 'asyncFunction';
      const arg = r.typeArguments?.params?.[0];
      if (!arg) fail(r, `${name}.${key}: Promise<T> needs its T (Promise<void> for nothing)`);
      returns = type(arg, `${name}.${key}`, { ret: true });
    } else {
      returns = type(r, `${name}.${key}`, { ret: true });
    }
    members.push({ name: key, kind, params, returns, doc: doc.text, throws, ...permField });
  }

  const unsupported = bindings[0]?.unsupported;
  if (unsupported === 'noop') {
    for (const member of members) {
      const ok = member.kind === 'event' || (member.kind === 'function' && member.returns.t === 'void');
      if (!ok) {
        const why =
          member.kind === 'asyncFunction'
            ? 'async methods return Promises'
            : member.kind === 'constant'
              ? 'constants have no safe fallback value'
              : 'sync methods with a non-void return type cannot return undefined safely';
        fail(
          bindings[0]!.d,
          `${name}.${member.name}: \`unsupported: 'noop'\` only supports sync void methods and onX events (${why}). Use \`unsupported: 'throw'\` (default) and check \`NativeModuleRegistry.get<${name}>('${name}')\` on unsupported targets.`,
        );
      }
    }
  }

  return {
    name,
    doc: modDoc.text,
    throws: modDoc.tags.filter((t) => t.tag === 'throws').map((t) => t.text),
    ...(modPermissions.length ? { permissions: modPermissions } : {}),
    ...(unsupported ? { unsupported } : {}),
    members,
    records: outRecords,
    enums: [...enums.values()],
    unions: outUnions,
  };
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
    if (m) tags.push({ tag: m[1], text: m[2] });
    else if (tags.length && l.trim()) tags[tags.length - 1].text += ` ${l.trim()}`;
    else if (!tags.length) text.push(l);
  }
  return { text: text.join('\n').trim(), tags };
}

// ---------------------------------------------------------------- schema (TypeScript strings)

const isSpaced = (s: string): boolean => s.includes(' ');
/** A string literal type as the hosts write it: 'it\'s'. */
const quoteTs = (v: string): string => `'${v.replace(/'/g, "\\'")}'`;

/** The TypeScript string of a type, as the hosts write it into native-modules.json. */
export function tsType(spec: ModuleSpec, t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'unknown':
    case 'void':
      return t.t;
    case 'int':
      return 'number';
    case 'nullable':
      return `${tsType(spec, t.of)} | null`;
    case 'array': {
      const e = tsType(spec, t.of);
      return isSpaced(e) ? `(${e})[]` : `${e}[]`;
    }
    case 'map':
      return `Record<string, ${tsType(spec, t.of)}>`;
    case 'enum':
      return spec.enums
        .find((e) => e.name === t.name)!
        .values.map(quoteTs)
        .join(' | ');
    case 'record': {
      const r = spec.records.find((x) => x.name === t.name)!;
      if (!r.fields.length) return 'Record<string, unknown>';
      return `{ ${r.fields.map((f) => `${f.name}${f.optional ? '?' : ''}: ${tsType(spec, f.type)}`).join('; ')} }`;
    }
    case 'union': {
      const u = spec.unions.find((x) => x.name === t.name)!;
      return u.cases
        .map(
          (c) =>
            `{ ${[`${u.tag}: ${quoteTs(c.value)}`, ...c.fields.map((f) => `${f.name}${f.optional ? '?' : ''}: ${tsType(spec, f.type)}`)].join('; ')} }`,
        )
        .join(' | ');
    }
    default:
      throw new Error(`unknown type ${(t as any).t}`);
  }
}

/** A parameter's schema type: optional ones drop their ` | null` (`name?: T`). */
function paramType(spec: ModuleSpec, p: ModuleSpecParam): string {
  const t = tsType(spec, p.type);
  return p.optional && t.endsWith(' | null') ? t.slice(0, -' | null'.length) : t;
}

/** The module's entry of native-modules.json (`{ name, members }`), as every host writes it. */
export function moduleSchema(spec: ModuleSpec) {
  return {
    name: spec.name,
    members: spec.members.map((m) => ({
      name: m.name,
      kind: m.kind,
      parameters: m.params.map((p) => ({ name: p.name, type: paramType(spec, p), optional: p.optional })),
      returns: tsType(spec, m.returns),
    })),
  };
}

/** A whole native-modules.json (version 1) for `specs`, modules sorted by name. */
export function specsSchema(specs: readonly ModuleSpec[]) {
  return { version: 1, modules: [...specs].sort((a, b) => (a.name < b.name ? -1 : 1)).map(moduleSchema) };
}

// ---------------------------------------------------------------- shared helpers

const lcFirst = (s: string): string => s[0].toLowerCase() + s.slice(1);
const kebab = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const ucFirst = (s: string): string => s[0].toUpperCase() + s.slice(1);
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
const camel = (v: string): string => {
  const w = words(v);
  const s = w.map((x, i) => (i ? ucFirst(x.toLowerCase()) : x.toLowerCase())).join('');
  return /^[0-9]/.test(s) || !s ? `v${s}` : s;
};
const upperSnake = (v: string): string => {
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
const q = (s: string): string => JSON.stringify(s);

function enumCases(e: ModuleSpecEnum, ident: (s: string) => string, lang: string): { raw: string; id: string }[] {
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

function header(c: string, source: string): string {
  return (
    `${c} Generated by \`bake native gen\` from ${source}. Do not edit: change the spec and build again.\n` +
    `${c} docs/design/native-module-specs.md\n`
  );
}

const docLines = (indent: string, prefix: string, text: string, extra: string[] = []): string => {
  const lines = [...(text ? text.split('\n') : []), ...extra];
  return lines.map((l) => `${indent}${prefix}${l ? ` ${l}` : ''}\n`).join('');
};

/** Does a type hold `unknown` anywhere (no Equatable / Sendable records then)? */
function holdsUnknown(spec: ModuleSpec, t: ModuleSpecType, seen = new Set<string>()): boolean {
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

// ---------------------------------------------------------------- Swift

function swiftType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return 'String';
    case 'number':
      return 'Double';
    case 'int':
      return 'Int';
    case 'boolean':
      return 'Bool';
    case 'unknown':
      return 'BakeNativeAny';
    case 'void':
      return 'Void';
    case 'nullable':
      return `${swiftType(t.of)}?`;
    case 'array':
      return `[${swiftType(t.of)}]`;
    case 'map':
      return `[String: ${swiftType(t.of)}]`;
    default:
      return t.name;
  }
}
const swiftId = (s: string): string => (SWIFT_KEYWORDS.has(s) ? `\`${s}\`` : s);
/** An optional `unknown` field (`x?: unknown`) may be left out: `BakeNativeAny?` (nil: absent). */
const optionalUnknown = (f: ModuleSpecField): boolean => f.optional && f.type.t === 'unknown';
const swiftFieldType = (f: ModuleSpecField): string => (optionalUnknown(f) ? 'BakeNativeAny?' : swiftType(f.type));

/**
 * The imports of generated Swift glue: the module that declares the framework's generated-code
 * SPI (`@_spi(BakeNativeGenerated)`, native/swift-public-api.txt) wherever it can be imported
 * (BakeNativeApple in the package, else the runtime module it is merged into: `hosts`). An SPI is
 * visible only through the module that declares it, not through one that re-exports it.
 */
export function swiftBakeNativeImports(hosts: readonly string[]): string {
  const chain = ['BakeNativeApple', ...hosts.filter((m) => m !== 'BakeNativeApple')];
  return (
    chain.map((m, i) => `#${i ? 'elseif' : 'if'} canImport(${m})\n@_spi(BakeNativeGenerated) import ${m}\n`).join('') +
    '#endif\n'
  );
}

/**
 * A tagged union as a Swift enum with associated values: one case per tag value (its fields as
 * labeled values), read and written as one JS object (the tag and the case's fields). The tag is
 * read as the nested string enum `Tag`, so a wrong tag is reported as an enum field is.
 */
function swiftUnion(spec: ModuleSpec, u: ModuleSpecUnion): string {
  const L: string[] = [];
  const plain = !holdsUnknown(spec, { t: 'union', name: u.name });
  const cases = u.cases.map((c) => ({ ...c, id: swiftId(camel(c.value)) }));
  L.push(
    `\n${docLines('', '///', u.doc, [`Tagged by \`${u.tag}\`.`])}public enum ${u.name}: BakeNativeValueConvertible, Sendable${plain ? ', Equatable' : ''} {\n`,
  );
  for (const c of cases) {
    const values = c.fields
      .map((f) => `${f.name}: ${swiftFieldType(f)}${f.type.t === 'nullable' || optionalUnknown(f) ? ' = nil' : ''}`)
      .join(', ');
    L.push(`${docLines('  ', '///', c.doc)}  case ${c.id}${values ? `(${values})` : ''}\n`);
  }
  L.push(`\n  /// The values of \`${u.tag}\`, one per case.\n  public enum Tag: String, BakeNativeEnum, Sendable {\n`);
  for (const c of cases) L.push(`    case ${c.id}${camel(c.value) === c.value ? '' : ` = ${q(c.value)}`}\n`);
  L.push(`  }\n`);
  L.push(`\n  public static func fromJS(_ value: Any) throws -> ${u.name} {\n`);
  L.push(`    let o = try BakeNativeGenerated.object(value, Self.self)\n`);
  L.push(`    let tag: Tag = try BakeNativeGenerated.field(o, ${q(u.tag)}, of: Self.self)\n    switch tag {\n`);
  for (const c of cases) {
    const args = c.fields
      .map((f) => `${f.name}: try BakeNativeGenerated.field(o, ${q(f.name)}, of: Self.self)`)
      .join(', ');
    L.push(`    case .${c.id}: return .${c.id}${args ? `(${args})` : ''}\n`);
  }
  L.push(`    }\n  }\n`);
  L.push(`\n  public func toJS() -> Any {\n    var o: [String: Any] = [:]\n    switch self {\n`);
  for (const c of cases) {
    const bind = c.fields.length ? `let .${c.id}(${c.fields.map((f) => f.name).join(', ')})` : `.${c.id}`;
    L.push(`    case ${bind}:\n      o[${q(u.tag)}] = ${q(c.value)}\n`);
    for (const f of c.fields) L.push(`      BakeNativeGenerated.put(&o, ${q(f.name)}, ${f.name})\n`);
  }
  L.push(`    }\n    return o\n  }\n`);
  L.push(`\n  public static var typeScript: String { ${q(tsType(spec, { t: 'union', name: u.name }))} }\n}\n`);
  return L.join('');
}

/** `<Name>Spec.swift`: the records, enums, the protocol and its glue. `host`: the module to import. */
export function swiftSpec(
  spec: ModuleSpec,
  { source = `${spec.name}.native.ts`, imports = ['BakeNativeKit'] }: { source?: string; imports?: string[] } = {},
): string {
  const L: string[] = [];
  L.push(header('//', source));
  // Framework code compiles in different targets (the runtime's own, an app framework).
  if (imports.length) L.push(swiftBakeNativeImports(imports));
  for (const e of spec.enums) {
    L.push(`\n${docLines('', '///', e.doc)}public enum ${e.name}: String, BakeNativeEnum, Sendable {\n`);
    for (const c of enumCases(e, camel, 'Swift'))
      L.push(`  case ${swiftId(c.id)}${c.id === c.raw ? '' : ` = ${q(c.raw)}`}\n`);
    L.push('}\n');
  }
  for (const r of spec.records) {
    const plain = !holdsUnknown(spec, { t: 'record', name: r.name });
    L.push(
      `\n${docLines('', '///', r.doc)}public struct ${r.name}: BakeNativeValueConvertible, Sendable${plain ? ', Equatable' : ''} {\n`,
    );
    for (const f of r.fields) L.push(`${docLines('  ', '///', f.doc)}  public var ${f.name}: ${swiftFieldType(f)}\n`);
    const args = r.fields
      .map((f) => `${f.name}: ${swiftFieldType(f)}${f.type.t === 'nullable' || optionalUnknown(f) ? ' = nil' : ''}`)
      .join(', ');
    L.push(`\n  public init(${args}) {\n${r.fields.map((f) => `    self.${f.name} = ${f.name}\n`).join('')}  }\n`);
    L.push(`\n  public static func fromJS(_ value: Any) throws -> ${r.name} {\n`);
    L.push(`    let o = try BakeNativeGenerated.object(value, Self.self)\n`);
    L.push(
      `    return ${r.name}(${r.fields.map((f) => `${f.name}: try BakeNativeGenerated.field(o, ${q(f.name)}, of: Self.self)`).join(', ')})\n  }\n`,
    );
    L.push(`\n  public func toJS() -> Any {\n    var o: [String: Any] = [:]\n`);
    for (const f of r.fields) L.push(`    BakeNativeGenerated.put(&o, ${q(f.name)}, ${f.name})\n`);
    L.push(`    return o\n  }\n`);
    L.push(`\n  public static var typeScript: String { ${q(tsType(spec, { t: 'record', name: r.name }))} }\n}\n`);
  }
  for (const u of spec.unions) L.push(swiftUnion(spec, u));

  const throwsDoc = (list: string[]): string[] =>
    list.map((t) => `- Throws: \`${t.split(' ')[0]}\`${t.includes(' ') ? `: ${t.slice(t.indexOf(' ') + 1)}` : ''}`);
  L.push(`\n${docLines('', '///', spec.doc, throwsDoc(spec.throws))}`);
  L.push(`/// \`native.${spec.name}\`: implement it with a class that conforms to this protocol. Its\n`);
  L.push(`/// dependencies are initializer parameters.\n`);
  L.push(`public protocol ${spec.name}Spec: BakeNativeModule {\n`);
  for (const m of spec.members) {
    L.push(
      docLines('  ', '///', m.doc, [
        ...throwsDoc(m.throws),
        ...(m.kind === 'asyncFunction'
          ? ['Called on a background task (an `@MainActor` implementation runs on main).']
          : m.kind === 'function'
            ? ['Called on the JS thread, inside the JS call: hop to main yourself, without waiting for it.']
            : m.kind === 'event'
              ? [
                  "Called on the JS thread when JS's first listener comes: start the source and call emit from any thread; the subscription is cancelled once, after the last listener goes (JS thread) or when the root closes (main).",
                ]
              : []),
      ]),
    );
    if (m.kind === 'constant') {
      L.push(`  var ${swiftId(m.name)}: ${swiftType(m.returns)} { get }\n`);
      continue;
    }
    if (m.kind === 'event') {
      const value = m.returns.t === 'void' ? '()' : `(${swiftType(m.returns)})`;
      L.push(
        `  func ${swiftId(m.name)}(emit: @escaping @Sendable ${value} -> Void) throws -> BakeNativeSubscription\n`,
      );
      continue;
    }
    const params = m.params.map((p) => `${swiftId(p.name)}: ${swiftType(p.type)}`).join(', ');
    const ret = m.returns.t === 'void' ? '' : ` -> ${swiftType(m.returns)}`;
    const effects = m.kind === 'asyncFunction' ? ' async throws' : ' throws';
    L.push(`  func ${swiftId(m.name)}(${params})${effects}${ret}\n`);
  }
  L.push('}\n');

  // The glue: name, members (conversion, threads, promises), all in an extension.
  L.push(`\nextension ${spec.name}Spec {\n  public static var name: String { ${q(spec.name)} }\n\n`);
  L.push(`  public var bakeNativeMembers: [BakeNativeMember] {\n    [\n`);
  for (const m of spec.members) {
    const params = m.params
      .map((p) => `.init(${q(p.name)}, ${q(paramType(spec, p))}${p.optional ? ', optional: true' : ''})`)
      .join(', ');
    const ret = q(tsType(spec, m.returns));
    if (m.kind === 'constant') {
      L.push(`      BakeNativeGenerated.constant(${q(m.name)}, returns: ${ret}) { self.${swiftId(m.name)}.toJS() },\n`);
      continue;
    }
    if (m.kind === 'event') {
      const emitted = m.returns.t === 'void' ? `{ emit(nil) }` : `{ value in emit(value.toJS()) }`;
      L.push(
        `      BakeNativeGenerated.event(${q(m.name)}, returns: ${ret}) { emit in try self.${swiftId(m.name)}(emit: ${emitted}) },\n`,
      );
      continue;
    }
    const decode = [
      `try BakeNativeGenerated.count(args, ${m.params.length})`,
      ...m.params.map(
        (p, i) => `let ${swiftId(p.name)}: ${swiftType(p.type)} = try BakeNativeGenerated.argument(args, ${i})`,
      ),
    ];
    const call = `self.${swiftId(m.name)}(${m.params.map((p) => `${swiftId(p.name)}: ${swiftId(p.name)}`).join(', ')})`;
    const argsName = m.params.length ? 'args' : 'args';
    L.push(
      `      BakeNativeGenerated.${m.kind === 'asyncFunction' ? 'asyncFunction' : 'function'}(${q(m.name)}, [${params}], returns: ${ret}) { ${argsName} in\n`,
    );
    for (const line of decode) L.push(`        ${line}\n`);
    const value =
      m.returns.t === 'void'
        ? `try ${m.kind === 'asyncFunction' ? 'await ' : ''}${call}; return nil`
        : `return try ${m.kind === 'asyncFunction' ? 'await ' : ''}${call}.toJS()`;
    if (m.kind === 'asyncFunction') {
      L.push(`        return { ${value} }\n`);
    } else {
      L.push(`        ${value}\n`);
    }
    L.push('      },\n');
  }
  L.push('    ]\n  }\n}\n');
  return L.join('');
}

// ---------------------------------------------------------------- Kotlin

function kotlinType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return 'String';
    case 'number':
      return 'Double';
    case 'int':
      return 'Long';
    case 'boolean':
      return 'Boolean';
    case 'unknown':
      return 'Any?';
    case 'void':
      return 'Unit';
    case 'nullable':
      return `${kotlinType(t.of)}?`;
    case 'array':
      return `List<${kotlinType(t.of)}>`;
    case 'map':
      return `Map<String, ${kotlinType(t.of)}>`;
    default:
      return t.name;
  }
}

/** Kotlin: a reader expression for value `v` of type `t` (JS values: Double, String, Boolean, List, Map, null). */
function kotlinRead(t: ModuleSpecType, v: string, spec: ModuleSpec): string {
  switch (t.t) {
    case 'string':
      return `BakeNativeGenerated.string(${v})`;
    case 'number':
      return `BakeNativeGenerated.double(${v})`;
    case 'int':
      return `BakeNativeGenerated.long(${v})`;
    case 'boolean':
      return `BakeNativeGenerated.boolean(${v})`;
    case 'unknown':
      return v;
    case 'nullable':
      return `${v}?.let { jsValue -> ${kotlinRead(t.of, 'jsValue', spec)} }`;
    case 'array':
      return `BakeNativeGenerated.list(${v}, ${q(tsType(spec, t))}) { jsValue -> ${kotlinRead(t.of, 'jsValue', spec)} }`;
    case 'map':
      return `BakeNativeGenerated.map(${v}, ${q(tsType(spec, t))}) { jsValue -> ${kotlinRead(t.of, 'jsValue', spec)} }`;
    case 'void':
      return 'Unit';
    default:
      return `${t.name}.fromJS(${v})`;
  }
}

function kotlinWrite(t: ModuleSpecType, v: string): string {
  switch (t.t) {
    case 'string':
    case 'boolean':
    case 'unknown':
      return v;
    case 'number':
      return v;
    case 'int':
      return `${v}.toDouble()`;
    case 'void':
      return 'null';
    case 'nullable':
      return `${v}?.let { jsValue -> ${kotlinWrite(t.of, 'jsValue')} }`;
    case 'array':
      return `${v}.map { jsValue -> ${kotlinWrite(t.of, 'jsValue')} }`;
    case 'map':
      return `${v}.mapValues { (_, jsValue) -> ${kotlinWrite(t.of, 'jsValue')} }`;
    default:
      return `${v}.toJS()`;
  }
}

const kotlinId = (s: string): string => (KOTLIN_KEYWORDS.has(s) ? `\`${s}\`` : s);

/** A record's fields written into a map under construction (`put`), absent optional ones left out. */
function kotlinPuts(fields: ModuleSpecField[], indent: string, self = ''): string {
  return fields
    .map((f) => {
      const v = `${self}${kotlinId(f.name)}`;
      return f.type.t === 'nullable'
        ? `${indent}${v}?.let { put(${q(f.name)}, ${kotlinWrite(f.type.of, 'it')}) }\n`
        : optionalUnknown(f)
          ? `${indent}${v}?.let { put(${q(f.name)}, it) }\n`
          : `${indent}put(${q(f.name)}, ${kotlinWrite(f.type, v)})\n`;
    })
    .join('');
}

/**
 * A tagged union as a sealed interface: a data class per case (a data object for a case without
 * fields), read and written as one JS object (the tag and the case's fields).
 */
function kotlinUnion(spec: ModuleSpec, u: ModuleSpecUnion): string {
  const L: string[] = [];
  const tags = u.cases.map((c) => quoteTs(c.value)).join(' | ');
  L.push(
    `\n${docLines('', '//', u.doc, [`Tagged by \`${u.tag}\`.`])}sealed interface ${u.name} {\n    fun toJS(): Map<String, Any?>\n`,
  );
  for (const c of u.cases) {
    const cls = upperCamel(c.value);
    L.push(`\n${docLines('    ', '//', c.doc)}`);
    if (!c.fields.length) {
      L.push(
        `    data object ${cls} : ${u.name} {\n        override fun toJS(): Map<String, Any?> = mapOf(${q(u.tag)} to ${q(c.value)})\n    }\n`,
      );
      continue;
    }
    L.push(`    data class ${cls}(\n`);
    for (const f of c.fields)
      L.push(
        `        val ${kotlinId(f.name)}: ${kotlinType(f.type)}${f.type.t === 'nullable' || optionalUnknown(f) ? ' = null' : ''},\n`,
      );
    L.push(
      `    ) : ${u.name} {\n        override fun toJS(): Map<String, Any?> = buildMap {\n            put(${q(u.tag)}, ${q(c.value)})\n${kotlinPuts(c.fields, '            ')}        }\n    }\n`,
    );
  }
  L.push(
    `\n    companion object {\n        const val TYPE_SCRIPT = ${q(tsType(spec, { t: 'union', name: u.name }))}\n`,
  );
  L.push(`        private const val TAG_TYPE_SCRIPT = ${q(tags)}\n`);
  L.push(`        private val TAGS = setOf(${u.cases.map((c) => q(c.value)).join(', ')})\n\n`);
  L.push(
    `        fun fromJS(value: Any?): ${u.name} {\n            val o = BakeNativeGenerated.record(value, ${q(u.name)}, TYPE_SCRIPT)\n`,
  );
  L.push(
    `            val tag = BakeNativeGenerated.field(o, ${q(u.name)}, ${q(u.tag)}, false) { jsValue -> if (jsValue is String && jsValue in TAGS) jsValue else throw BakeNativeGenerated.mismatch(TAG_TYPE_SCRIPT, jsValue) }\n`,
  );
  L.push(`            return when (tag) {\n`);
  for (const c of u.cases) {
    const cls = upperCamel(c.value);
    if (!c.fields.length) {
      L.push(`                ${q(c.value)} -> ${cls}\n`);
      continue;
    }
    L.push(`                ${q(c.value)} -> ${cls}(\n`);
    for (const f of c.fields) {
      L.push(
        `                    ${kotlinId(f.name)} = BakeNativeGenerated.field(o, ${q(u.name)}, ${q(f.name)}, ${f.optional}) { jsValue -> ${kotlinRead(f.type, 'jsValue', spec)} },\n`,
      );
    }
    L.push(`                )\n`);
  }
  L.push(
    `                else -> throw BakeNativeGenerated.mismatch(TAG_TYPE_SCRIPT, tag)\n            }\n        }\n    }\n}\n`,
  );
  return L.join('');
}

/** `<Name>Spec.kt`: data classes, enums, the abstract class and its glue, in `pkg`. */
export function kotlinSpec(
  spec: ModuleSpec,
  pkg: string,
  { source = `${spec.name}.native.ts` }: { source?: string } = {},
): string {
  const L: string[] = [];
  L.push(header('//', source));
  L.push(`@file:Suppress("RedundantSuppression", "unused", "UNCHECKED_CAST")\n\npackage ${pkg}\n\n`);
  L.push(
    `import com.bakenative.modules.BakeNativeGenerated\nimport com.bakenative.modules.BakeNativeMember\nimport com.bakenative.modules.BakeNativeSpecModule\n`,
  );
  if (spec.members.some((m) => m.kind === 'event')) L.push(`import com.bakenative.modules.BakeNativeSubscription\n`);
  for (const e of spec.enums) {
    const cases = enumCases(e, upperSnake, 'Kotlin');
    L.push(
      `\n${docLines('', '//', e.doc)}enum class ${e.name}(val raw: String) {\n${cases.map((c) => `    ${c.id}(${q(c.raw)}),\n`).join('')}    ;\n\n`,
    );
    L.push(`    fun toJS(): Any = raw\n\n    companion object {\n`);
    L.push(`        const val TYPE_SCRIPT = ${q(tsType(spec, { t: 'enum', name: e.name }))}\n`);
    L.push(
      `        fun fromJS(value: Any?): ${e.name} = entries.firstOrNull { it.raw == value } ?: throw BakeNativeGenerated.mismatch(TYPE_SCRIPT, value)\n    }\n}\n`,
    );
  }
  for (const r of spec.records) {
    L.push(`\n${docLines('', '//', r.doc)}data class ${r.name}(\n`);
    for (const f of r.fields)
      L.push(
        `    val ${kotlinId(f.name)}: ${kotlinType(f.type)}${f.type.t === 'nullable' || optionalUnknown(f) ? ' = null' : ''},\n`,
      );
    // An absent optional field stays absent on the way back (as on the Apple and Rust hosts).
    L.push(`) {\n    fun toJS(): Map<String, Any?> = buildMap {\n`);
    L.push(kotlinPuts(r.fields, '        '));
    L.push(
      `    }\n\n    companion object {\n        const val TYPE_SCRIPT = ${q(tsType(spec, { t: 'record', name: r.name }))}\n`,
    );
    L.push(
      `        fun fromJS(value: Any?): ${r.name} {\n            val o = BakeNativeGenerated.record(value, ${q(r.name)}, TYPE_SCRIPT)\n`,
    );
    L.push(`            return ${r.name}(\n`);
    for (const f of r.fields) {
      L.push(
        `                ${kotlinId(f.name)} = BakeNativeGenerated.field(o, ${q(r.name)}, ${q(f.name)}, ${f.optional}) { jsValue -> ${kotlinRead(f.type, 'jsValue', spec)} },\n`,
      );
    }
    L.push(`            )\n        }\n    }\n}\n`);
  }
  for (const u of spec.unions) L.push(kotlinUnion(spec, u));
  L.push(
    `\n/**\n${docLines(
      ' ',
      '*',
      spec.doc,
      spec.throws.map((t) => `@throws ${t}`),
    )} *\n * \`native.${spec.name}\`: extend it with a class that implements the members. Its dependencies\n * are constructor parameters.\n */\n`,
  );
  L.push(`abstract class ${spec.name}Spec : BakeNativeSpecModule(${q(spec.name)}) {\n`);
  for (const m of spec.members) {
    L.push(
      `    /**\n${docLines('     ', '*', m.doc, [...m.throws.map((t) => `@throws ${t}`), m.kind === 'asyncFunction' ? 'Called on a background thread (use withContext(Dispatchers.Main) for UI work).' : m.kind === 'function' ? 'Called on the JS thread, inside the JS call: post UI work to the main thread without waiting for it.' : m.kind === 'event' ? "Called on the JS thread when JS's first listener comes: start the source, call emit from any thread; cancel the subscription to stop it (after the last listener goes)." : 'Read once, when the module is installed.'])}     */\n`,
    );
    if (m.kind === 'constant') {
      L.push(`    abstract val ${kotlinId(m.name)}: ${kotlinType(m.returns)}\n\n`);
      continue;
    }
    if (m.kind === 'event') {
      const value = m.returns.t === 'void' ? '()' : `(${kotlinType(m.returns)})`;
      L.push(`    abstract fun ${kotlinId(m.name)}(emit: ${value} -> Unit): BakeNativeSubscription\n\n`);
      continue;
    }
    const params = m.params.map((p) => `${kotlinId(p.name)}: ${kotlinType(p.type)}`).join(', ');
    const ret = m.returns.t === 'void' ? '' : `: ${kotlinType(m.returns)}`;
    L.push(`    abstract ${m.kind === 'asyncFunction' ? 'suspend ' : ''}fun ${kotlinId(m.name)}(${params})${ret}\n\n`);
  }
  L.push(`    final override fun members(): List<BakeNativeMember> = listOf(\n`);
  for (const m of spec.members) {
    const params = m.params
      .map((p) => `BakeNativeMember.Parameter(${q(p.name)}, ${q(paramType(spec, p))}, ${p.optional})`)
      .join(', ');
    const ret = q(tsType(spec, m.returns));
    if (m.kind === 'constant') {
      L.push(
        `        BakeNativeGenerated.constant(${q(m.name)}, ${ret}) { ${kotlinWrite(m.returns, kotlinId(m.name))} },\n`,
      );
      continue;
    }
    if (m.kind === 'event') {
      const emitted =
        m.returns.t === 'void' ? `{ emit(null) }` : `{ jsValue -> emit(${kotlinWrite(m.returns, 'jsValue')}) }`;
      L.push(`        BakeNativeGenerated.event(${q(m.name)}, ${ret}) { emit -> ${kotlinId(m.name)} ${emitted} },\n`);
      continue;
    }
    const decoded = m.params.map(
      (p, i) => `BakeNativeGenerated.argument(jsArgs, ${i}) { jsValue -> ${kotlinRead(p.type, 'jsValue', spec)} }`,
    );
    const call = `${kotlinId(m.name)}(${decoded.join(', ')})`;
    const fn = m.kind === 'asyncFunction' ? 'asyncFunction' : 'function';
    const body = m.returns.t === 'void' ? `${call}; null` : `${kotlinWrite(m.returns, call)}`;
    L.push(`        BakeNativeGenerated.${fn}(${q(m.name)}, listOf(${params}), ${ret}) { jsArgs -> ${body} },\n`);
  }
  L.push(`    )\n}\n`);
  return L.join('');
}

// ---------------------------------------------------------------- Rust

function rustType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return 'String';
    case 'number':
      return 'f64';
    case 'int':
      return 'i64';
    case 'boolean':
      return 'bool';
    case 'unknown':
      return 'Any';
    case 'void':
      return '()';
    case 'nullable':
      return `Option<${rustType(t.of)}>`;
    case 'array':
      return `Vec<${rustType(t.of)}>`;
    case 'map':
      return `HashMap<String, ${rustType(t.of)}>`;
    default:
      return t.name;
  }
}
export const rustId = (s: string): string => (RUST_KEYWORDS.has(s) ? `r#${s}` : s);
/** An optional `unknown` field may be left out: `OptionalAny` (its TypeScript stays `unknown`). */
export const rustFieldType = (f: ModuleSpecField): string => (optionalUnknown(f) ? 'OptionalAny' : rustType(f.type));

export function rustTrait(spec: ModuleSpec): string {
  const L: string[] = [];
  L.push(`pub trait ${spec.name}Spec: Send + Sync + 'static {\n`);
  for (const m of spec.members) {
    L.push(
      docLines('    ', '///', m.doc, [
        m.kind === 'asyncFunction'
          ? 'Called on a worker thread; the promise settles with the result.'
          : m.kind === 'function'
            ? "Called on the JS thread, inside the JS call: post UI work to the host's UI thread without waiting for it."
            : m.kind === 'event'
              ? "Called on the JS thread when JS's first listener comes: start the source, call emit from any thread; the returned subscription stops it (after the last listener goes)."
              : 'Read once, when the module is installed.',
      ]),
    );
    if (m.kind === 'event') {
      const value = m.returns.t === 'void' ? '' : rustType(m.returns);
      L.push(
        `    fn ${rustId(snake(m.name))}(&self, emit: Box<dyn Fn(${value}) + Send + Sync>) -> Result<Subscription, ModuleError>;\n`,
      );
      continue;
    }
    const params = m.params.map((p) => `, ${rustId(snake(p.name))}: ${rustType(p.type)}`).join('');
    const ret = m.kind === 'constant' ? rustType(m.returns) : `Result<${rustType(m.returns)}, ModuleError>`;
    L.push(`    fn ${rustId(snake(m.name))}(&self${params}) -> ${ret};\n`);
  }
  L.push('}\n\n');
  return L.join('');
}

/** `<snake>_spec.rs`: records, enums, the trait and `<snake>_module::<T>` (the glue). */
export function rustSpec(
  spec: ModuleSpec,
  { source = `${spec.name}.native.ts`, crate = 'bake_runtime' }: { source?: string; crate?: string } = {},
): string {
  const s = snake(spec.name);
  const L: string[] = [];
  L.push(header('//', source));
  L.push(`#![allow(non_snake_case, dead_code, unused_imports, clippy::all)]\n\n`);
  L.push(`use std::collections::HashMap;\nuse std::sync::Arc;\n\nuse ${crate}::modules::*;\n`);
  for (const e of spec.enums) {
    L.push(
      `\n${crate}::modules::js_enum! {\n${docLines('    ', '///', e.doc)}    pub enum ${e.name} { ${enumCases(
        e,
        upperCamel,
        'Rust',
      )
        .map((c) => `${c.id} = ${q(c.raw)}`)
        .join(', ')} }\n}\n`,
    );
  }
  for (const r of spec.records) {
    L.push(
      `\n${crate}::modules::js_record! {\n${docLines('    ', '///', r.doc)}    pub struct ${r.name} { ${r.fields.map((f) => `pub ${f.name}: ${rustFieldType(f)}`).join(', ')} }\n}\n`,
    );
  }
  // A tagged union: an enum with a struct variant per case, its tag field in brackets.
  for (const u of spec.unions) {
    L.push(
      `\n${crate}::modules::js_union! {\n${docLines('    ', '///', u.doc, [`Tagged by \`${u.tag}\`.`])}    pub enum ${u.name} [${q(u.tag)}] {\n`,
    );
    for (const c of u.cases) {
      L.push(
        `${docLines('        ', '///', c.doc)}        ${upperCamel(c.value)} = ${q(c.value)} {${c.fields.length ? ` ${c.fields.map((f) => `${f.name}: ${rustFieldType(f)}`).join(', ')} ` : ''}},\n`,
      );
    }
    L.push(`    }\n}\n`);
  }
  L.push(
    `\n${docLines(
      '',
      '///',
      spec.doc,
      spec.throws.map(
        (t) => `Throws \`${t.split(' ')[0]}\`${t.includes(' ') ? `: ${t.slice(t.indexOf(' ') + 1)}` : ''}`,
      ),
    )}`,
  );
  L.push(
    `/// \`native.${spec.name}\`: implement it on a type (its dependencies are its fields);\n/// \`${s}_module(value)\` makes it a module.\n`,
  );
  L.push(rustTrait(spec));
  L.push(`struct ${spec.name}Glue<T: ${spec.name}Spec>(Arc<T>);\n\n`);
  L.push(
    `impl<T: ${spec.name}Spec> NativeModule for ${spec.name}Glue<T> {\n    fn name(&self) -> &str {\n        ${q(spec.name)}\n    }\n\n`,
  );
  L.push(`    fn definition(&self) -> ModuleDefinition {\n        let mut definition = ModuleDefinition::new();\n`);
  for (const m of spec.members) {
    const names = `&[${m.params.map((p) => q(p.name)).join(', ')}]`;
    const pat = `(${m.params.map((p) => `${rustId(snake(p.name))},`).join(' ')})`;
    const ptys = `(${m.params.map((p) => `${rustType(p.type)},`).join(' ')})`;
    const args = m.params.map((p) => `, ${rustId(snake(p.name))}`).join('');
    const mname = rustId(snake(m.name));
    L.push(`        let module = self.0.clone();\n`);
    if (m.kind === 'constant') {
      L.push(`        definition = definition.constant(${q(m.name)}, move || module.${mname}());\n`);
    } else if (m.kind === 'event') {
      const emitted =
        m.returns.t === 'void' ? `move || sink.emit(())` : `move |value: ${rustType(m.returns)}| sink.emit(value)`;
      L.push(
        `        definition = definition.event::<${rustType(m.returns)}>(${q(m.name)}, move |sink: EventSink| module.${mname}(Box::new(${emitted})));\n`,
      );
    } else if (m.kind === 'function') {
      L.push(
        `        definition = definition.function(${q(m.name)}, ${names}, move |${pat}: ${ptys}| module.${mname}(${args.slice(2)}));\n`,
      );
    } else {
      L.push(
        `        definition = definition.async_function(${q(m.name)}, ${names}, move |${pat}: ${ptys}, promise: Promise<${rustType(m.returns)}>| {\n`,
      );
      L.push(
        `            let module = module.clone();\n            generated::on_worker(move || match module.${mname}(${args.slice(2)}) {\n                Ok(v) => promise.resolve(v),\n                Err(e) => promise.reject(e),\n            });\n            Ok(())\n        });\n`,
      );
    }
  }
  L.push(`        definition\n    }\n}\n\n`);
  L.push(`/// \`module\` as \`native.${spec.name}\`: \`modules.register_arc(${s}_module(MyImpl::new(...)))\`.\n`);
  L.push(
    `pub fn ${s}_module<T: ${spec.name}Spec>(module: T) -> Arc<dyn NativeModule> {\n    Arc::new(${spec.name}Glue(Arc::new(module)))\n}\n`,
  );
  return L.join('');
}

// ---------------------------------------------------------------- web

/** A type as the web runtime's descriptor (native-args.js): records by their variable. */
function webType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return '"s"';
    case 'number':
      return '"n"';
    case 'int':
      return '"i"';
    case 'boolean':
      return '"b"';
    case 'unknown':
      return '"u"';
    case 'nullable':
      return `{ o: ${webType(t.of)} }`;
    case 'array':
      return `{ a: ${webType(t.of)} }`;
    case 'map':
      return `{ m: ${webType(t.of)} }`;
    case 'void':
      return 'undefined';
    default:
      return t.name;
  }
}

/**
 * `<Name>Spec.js`: the web glue. Calls of the module's web implementation (registerWebModule)
 * check their arguments against the spec first, with the hosts' E_ARGUMENT messages; only the
 * types this spec uses are written, the checks are @bake-native/octane/native-args.
 */
export function webSpec(spec: ModuleSpec, { source = `${spec.name}.native.ts` }: { source?: string } = {}): string {
  // Only the records and enums a parameter reaches (a return type is not checked).
  const used = new Set<string>();
  const reach = (t: ModuleSpecType): void => {
    if ('of' in t) return reach(t.of);
    if ((t.t !== 'record' && t.t !== 'enum' && t.t !== 'union') || used.has(t.name)) return;
    used.add(t.name);
    if (t.t === 'record') for (const f of spec.records.find((r) => r.name === t.name)!.fields) reach(f.type);
    if (t.t === 'union')
      for (const c of spec.unions.find((u) => u.name === t.name)!.cases) for (const f of c.fields) reach(f.type);
  };
  for (const m of spec.members) for (const p of m.params) reach(p.type);
  const enums = spec.enums.filter((e) => used.has(e.name));
  const records = spec.records.filter((r) => used.has(r.name));
  const unions = spec.unions.filter((u) => used.has(u.name));
  const L: string[] = [header('//', source)];
  L.push(`import { webSpec } from '@bake-native/core';\n`);
  if (used.size) L.push('\n');
  for (const e of enums) L.push(`const ${e.name} = { e: [${e.values.map(q).join(', ')}] };\n`);
  // Records may refer to each other: declared first, fields after.
  for (const r of records) L.push(`const ${r.name} = { r: ${q(r.name)} };\n`);
  for (const u of unions) L.push(`const ${u.name} = { u: ${q(u.name)}, k: ${q(u.tag)} };\n`);
  const webFields = (fields: ModuleSpecField[]) =>
    `[${fields.map((f) => `[${q(f.name)}, ${webType(f.type)}${f.optional ? ', 1' : ''}]`).join(', ')}]`;
  for (const r of records) L.push(`${r.name}.f = ${webFields(r.fields)};\n`);
  for (const u of unions)
    L.push(`${u.name}.c = [${u.cases.map((c) => `[${q(c.value)}, ${webFields(c.fields)}]`).join(', ')}];\n`);
  L.push(`\nwebSpec(${q(spec.name)}, {\n`);
  for (const m of spec.members) {
    if (m.kind === 'constant') continue;
    L.push(
      `  ${m.name}: [${[m.kind === 'asyncFunction' ? 1 : 0, ...m.params.map((p) => webType(p.type))].join(', ')}],\n`,
    );
  }
  L.push('});\n');
  return L.join('');
}

// ---------------------------------------------------------------- JS declarations

/** The `native.<Name>` member types (one interface body), from the schema strings. */
export function dtsMembers(spec: ModuleSpec, indent = '    '): string {
  return spec.members
    .map((m) => {
      const doc = m.doc ? `${indent}/** ${m.doc.replace(/\n/g, ' ')} */\n` : '';
      if (m.kind === 'constant') return `${doc}${indent}readonly ${m.name}: ${tsType(spec, m.returns)};\n`;
      if (m.kind === 'event')
        return `${doc}${indent}${m.name}(listener: (${m.returns.t === 'void' ? '' : `value: ${tsType(spec, m.returns)}`}) => void): () => void;\n`;
      const params = m.params.map((p) => `${p.name}${p.optional ? '?' : ''}: ${paramType(spec, p)}`).join(', ');
      const r = tsType(spec, m.returns);
      return `${doc}${indent}${m.name}(${params}): ${m.kind === 'asyncFunction' ? `Promise<${r}>` : r};\n`;
    })
    .join('');
}

/** Every file of one spec: [{ path, text }] (`lang`: which ones). */
export function specFiles(
  spec: ModuleSpec,
  {
    source,
    swiftImports,
    kotlinPackage = 'com.bakenative.generated',
    rustCrate,
    langs = ['swift', 'kotlin', 'rust'],
  }: {
    source?: string;
    swiftImports?: string[];
    kotlinPackage?: string;
    rustCrate?: string;
    langs?: string[];
  } = {},
): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  if (langs.includes('swift'))
    out.push({ path: `${spec.name}Spec.swift`, text: swiftSpec(spec, { source, imports: swiftImports }) });
  if (langs.includes('kotlin'))
    out.push({ path: `${spec.name}Spec.kt`, text: kotlinSpec(spec, kotlinPackage, { source }) });
  if (langs.includes('rust'))
    out.push({ path: `${snake(spec.name)}_spec.rs`, text: rustSpec(spec, { source, crate: rustCrate }) });
  if (langs.includes('web')) out.push({ path: `${spec.name}Spec.js`, text: webSpec(spec, { source }) });
  return out;
}

export { snake as specSnake };

// ---------------------------------------------------------------- files on disk

/**
 * Generates the files of each spec into `out` (default: `generated/` next to the spec). With
 * `check`, writes nothing and returns the stale files. Line endings are not content.
 * Returns { written, stale, specs } (paths relative to the current directory).
 */
export function generateSpecs(
  files: readonly string[],
  {
    out,
    langs,
    swiftImports,
    kotlinPackage,
    rustCrate,
    check = false,
    fs = defaultFs(),
  }: {
    out?: string;
    langs?: string[];
    swiftImports?: string[];
    kotlinPackage?: string;
    rustCrate?: string;
    check?: boolean;
    fs?: SpecFs;
  } = {},
): { written: string[]; stale: string[]; specs: ModuleSpec[] } {
  const written: string[] = [];
  const stale: string[] = [];
  const specs: ModuleSpec[] = [];
  for (const file of files) {
    const source = file.replace(/\\/g, '/').split('/').pop() ?? file;
    const spec = parseModuleSpec(fs.read(file), source);
    specs.push(spec);
    const dir = out ?? fs.join(fs.dirname(file), 'generated');
    for (const f of specFiles(spec, { source, swiftImports, kotlinPackage, rustCrate, langs })) {
      const dest = fs.join(dir, f.path);
      const same = fs.exists(dest) && fs.read(dest).replace(/\r\n/g, '\n') === f.text;
      if (same) continue;
      if (check) {
        stale.push(fs.rel(dest));
        continue;
      }
      fs.write(dest, f.text);
      written.push(fs.rel(dest));
    }
  }
  return { written, stale, specs };
}

function defaultFs(): SpecFs {
  // Lazy: the generator itself is pure and runs in tests without a file system.
  const req = ((globalThis.process as any)?.getBuiltinModule ?? (() => null)) as (id: string) => any;
  const nodeFs = req('node:fs');
  const nodePath = req('node:path');
  return {
    read: (f: string) => nodeFs.readFileSync(f, 'utf8'),
    exists: (f: string) => nodeFs.existsSync(f),
    list: (d: string) => nodeFs.readdirSync(d),
    write: (f: string, t: string) => {
      nodeFs.mkdirSync(nodePath.dirname(f), { recursive: true });
      nodeFs.writeFileSync(f, t);
    },
    join: nodePath.join,
    dirname: nodePath.dirname,
    rel: (f: string) => nodePath.relative(process.cwd(), f) || f,
  };
}

// ---------------------------------------------------------------- an app's modules (bake build)

/**
 * The app's module specs: every `native/<name>/<Module>.native.ts` (src/registry.ts appModules:
 * registry modules from `bake add` and the app's own), parsed, by module name. Throws a
 * ModuleSpecError for a malformed one.
 */
export function appModuleSpecs(root: string, fs: SpecFs = defaultFs()): Map<string, ModuleSpec> {
  const out = new Map<string, ModuleSpec>();
  for (const m of appModules(root)) {
    if (m.kind === 'view') continue;
    const spec = m.files.find((f: any) => f.role === 'spec');
    if (!spec) continue;
    const parsed = parseModuleSpec(fs.read(fs.join(m.dir, spec.path)), `native/${m.name}/${spec.path}`);
    out.set(parsed.name, parsed);
  }
  return out;
}

/**
 * The app modules the bundles call, with their specs: [{ spec, optional }] sorted by name.
 * Throws (naming each) for a module without a spec: its glue and its registration come from it.
 */
export function calledSpecs(
  specs: Map<string, ModuleSpec>,
  appModules: { required?: readonly string[]; optional?: readonly string[] } = { required: [], optional: [] },
): { spec: ModuleSpec; optional: boolean }[] {
  // The runtime's own modules (Platform, Storage, Haptics) are registered by every host.
  const required = new Set<string>(appModuleNames(appModules.required ?? []));
  const names: string[] = appModuleNames([...(appModules.required ?? []), ...(appModules.optional ?? [])]);
  const missing = names.filter((n) => !specs.has(n));
  if (missing.length) {
    const e = new ModuleSpecError(
      'native',
      0,
      missing
        .map(
          (n) =>
            `native.${n}: the app calls this module and there is no spec for it; declare it in native/${kebab(n)}/${n}.native.ts (bake module new ${n})`,
        )
        .join('\n'),
    );
    throw e;
  }
  return names.map((n) => ({ spec: specs.get(n)!, optional: !required.has(n) }));
}

const label = (name: string): string => lcFirst(name);

/**
 * The registration of the app's own modules and their glue, per host family: [{ path, text }]
 * relative to the registration directory (.bake/native/<target>). `called`: calledSpecs(...).
 *   apple    BakeNativeBundleModules.swift (the app target compiles it) + the contracts in the
 *            BakeNativeAppModules package (Sources/BakeNativeAppModules/Specs/<Name>Spec.swift)
 *   android  the generated Gradle module's Kotlin: BakeNativeBundleModules.kt + <Name>Spec.kt
 *   windows  the bakenative-app-modules crate: bundle_modules.rs + <snake>_spec.rs
 */
export function appModuleFiles(
  family: string,
  target: string,
  called: { spec: ModuleSpec; optional: boolean }[],
  contracts: ModuleSpec[] = called.map((c) => c.spec),
): { path: string; text: string }[] {
  const listed = called.map((c) => (c.optional ? `${c.spec.name} (optional)` : c.spec.name)).join(', ') || 'none';
  const source = (s: ModuleSpec) => `native/${kebab(s.name)}/${s.name}.native.ts`;
  if (family === 'apple') {
    const host = target === 'ios' ? 'BakeNativeKit' : 'BakeNativeCore';
    const params = called
      .map((c) => `${label(c.spec.name)}: ${c.optional ? `(any ${c.spec.name}Spec)? = nil` : `any ${c.spec.name}Spec`}`)
      .join(', ');
    const text = `// Generated by \`bake native link\` from the app's own modules its ${target} bundles call
// (manifest.json requires.nativeModules, requires.optionalNativeModules): ${listed}.
// Do not edit; rebuild the app instead. Add this file to the app target.
${swiftBakeNativeImports([host])}import BakeNativeAppModules

/// Every native module the bundles call, as the registry a screen takes:
/// \`BakeNativeView(..., modules: BakeNativeBundleModules.root(...))\`. It holds the modules the generated
/// code creates itself (\`entries\`: the first-party and registry modules, fresh for each root) and
/// the app's own, which the host creates (their initializers take what they need) and passes here:
/// one the bundles call unguarded is a required parameter, so leaving it out does not compile.
/// Their contracts (\`<Name>Spec\`) are in BakeNativeAppModules. Shadows the package's
/// first-party-only one.
enum BakeNativeBundleModules {
  static var entries: [BakeNativeModuleEntry] { BakeNativeAppModules.entries }

  static func root(${params}) -> BakeNativeModuleRegistry {
    let registry = BakeNativeModuleRegistry(entries: entries)${called.length ? `\n    let modules: [BakeNativeModule?] = [${called.map((c) => label(c.spec.name)).join(', ')}]\n    registry.register(contentsOf: modules.compactMap { $0 })` : ''}
    return registry
  }
}
`;
    return [
      { path: 'BakeNativeBundleModules.swift', text },
      ...contracts.map((sp) => ({
        path: `Sources/BakeNativeAppModules/Specs/${sp.name}Spec.swift`,
        text: swiftSpec(sp, { source: source(sp), imports: [host] }),
      })),
    ];
  }
  if (family === 'android') {
    const dir = 'src/main/kotlin/com/bakenative/generated';
    const params = called
      .map((c) => `${label(c.spec.name)}: ${c.spec.name}Spec${c.optional ? '? = null' : ''}`)
      .join(', ');
    const text = `// Generated by \`bake native link\` from the app's own modules its ${target} bundles call
// (manifest.json requires.nativeModules, requires.optionalNativeModules): ${listed}.
// Do not edit; rebuild the app instead.
package com.bakenative.generated

import com.bakenative.modules.BakeNativeModule

/**
 * The app's own modules the bundles call: the host creates them (their constructors take what
 * they need) and registers them on a root, \`bakeNativeView.modules.registerAll(BakeNativeBundleModules.root(...))\`
 * before \`load\`. One the bundles call unguarded is a required parameter.
 */
object BakeNativeBundleModules {
    @JvmStatic fun root(${params}): List<BakeNativeModule> = listOfNotNull(${called.map((c) => label(c.spec.name)).join(', ')})
}
`;
    return [
      { path: `${dir}/BakeNativeBundleModules.kt`, text },
      ...contracts.map((sp) => ({
        path: `${dir}/${sp.name}Spec.kt`,
        text: kotlinSpec(sp, 'com.bakenative.generated', { source: source(sp) }),
      })),
    ];
  }
  const params = called
    .map((c) => `${snake(c.spec.name)}: ${c.optional ? `Option<impl ${c.spec.name}Spec>` : `impl ${c.spec.name}Spec`}`)
    .join(', ');
  const body = called
    .map((c) =>
      c.optional
        ? `    if let Some(m) = ${snake(c.spec.name)} { out.push(${snake(c.spec.name)}_module(m)); }\n`
        : `    out.push(${snake(c.spec.name)}_module(${snake(c.spec.name)}));\n`,
    )
    .join('');
  const text = `// Generated by \`bake native link\` from the app's own modules its ${target} bundles call
// (manifest.json requires.nativeModules, requires.optionalNativeModules): ${listed}.
// Do not edit; rebuild the app instead.
#![allow(unused_imports, unused_mut)]

use std::sync::Arc;

use bake_runtime::modules::NativeModule;
${called.map((c) => `pub use crate::${snake(c.spec.name)}_spec::*;\n`).join('')}
/// The app's own modules the bundles call: the host creates them and registers them on a root
/// (\`for m in bundle_modules::root(...) { options.modules.register_arc(m) }\`). One the bundles call
/// unguarded is a required parameter.
pub fn root(${params}) -> Vec<Arc<dyn NativeModule>> {
    let mut out: Vec<Arc<dyn NativeModule>> = Vec::new();
${body}    out
}
`;
  return [
    { path: 'bundle_modules.rs', text },
    ...contracts.map((sp) => ({ path: `${snake(sp.name)}_spec.rs`, text: rustSpec(sp, { source: source(sp) }) })),
  ];
}
