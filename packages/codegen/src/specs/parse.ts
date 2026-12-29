import { parseSync } from '@bake-native/compiler';
import {
  KOTLIN_KEYWORDS,
  MEMBER_NAME,
  MODULE_NAME,
  ModuleSpecError,
  RESERVED_MEMBERS,
  RUST_KEYWORDS,
  SPEC_PACKAGES,
  SWIFT_KEYWORDS,
  camel,
  readDoc,
  specImportProblem,
  upperCamel,
  type ModuleDoc,
  type ModuleSpec,
  type ModuleSpecEnum,
  type ModuleSpecField,
  type ModuleSpecMember,
  type ModuleSpecParam,
  type ModuleSpecRecord,
  type ModuleSpecType,
  type ModuleSpecUnion,
  type ModuleSpecUnionCase,
} from './types.ts';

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
  const nullIfMissing: string[] = [];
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
            "ambient `export declare const` bindings were replaced: write `export const <Name> = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<<Name>>('<Name>');`",
          );
        }
        const method = callee.property.name;
        if (method !== 'getEnforcing') {
          fail(
            d,
            "a spec binding must use `NativeModuleRegistry.getEnforcing<<Name>>('<Name>')` (top-level `get()` runs during first-screen baking; call `NativeModuleRegistry.get` inside a handler or effect instead)",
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
            "a spec may only bind the module as `export const <Name> = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<<Name>>('<Name>'[, options]);`",
          );
        }
        let unsupported: 'throw' | 'noop' | undefined;
        if (argCount === 2) {
          const opts = unwrapTs(init.arguments[1]);
          if (opts?.type !== 'ObjectExpression') {
            fail(init.arguments[1], 'getEnforcing options must be an object literal');
          }
          for (const prop of opts.properties ?? []) {
            if (prop.type !== 'Property' || prop.kind !== 'init') {
              fail(prop, 'getEnforcing options require plain properties');
            }
            const key = propName(prop);
            if (key === 'nullIfMissing') {
              const list = unwrapTs(prop.value);
              if (list.type !== 'ArrayExpression') fail(prop, 'nullIfMissing requires an array of constant names');
              for (const item of list.elements) {
                const constant = stringLit(item);
                if (!constant) fail(prop, 'nullIfMissing requires string literals');
                nullIfMissing.push(constant);
              }
              continue;
            }
            if (key !== 'unsupported') {
              fail(prop, `unknown getEnforcing option "${key ?? ''}" (expected "unsupported" or "nullIfMissing")`);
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
  const { d: mod, doc: modDoc } = modules[0]!;
  const name: string = mod.id.name;
  if (!MODULE_NAME.test(name)) fail(mod, `module ${name}: use an UpperCamelCase name`);
  if (bindings.length > 1)
    fail(
      bindings[1]!.d,
      `a spec declares at most one module binding (\`export const ${name} = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<${name}>('${name}');\`)`,
    );
  if (
    bindings.length === 1 &&
    (bindings[0]!.name !== name || bindings[0]!.typeName !== name || bindings[0]!.argName !== name)
  ) {
    fail(
      bindings[0]!.d,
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
    const tag = tags[0]!;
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

  for (const key of nullIfMissing) {
    const member = members.find((m) => m.name === key);
    if (member?.kind !== 'constant' || member.returns.t !== 'nullable')
      fail(bindings[0]!.d, 'nullIfMissing requires a nullable constant: ' + name + '.' + key);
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
    ...(nullIfMissing.length ? { nullIfMissing } : {}),
    members,
    records: outRecords,
    enums: [...enums.values()],
    unions: outUnions,
  };
}
