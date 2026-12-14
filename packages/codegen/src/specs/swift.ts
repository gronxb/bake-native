import { paramType, tsType } from './schema.ts';
import {
  SWIFT_KEYWORDS,
  camel,
  docLines,
  enumCases,
  holdsUnknown,
  optionalUnknown,
  q,
  specHeader,
  type ModuleSpec,
  type ModuleSpecField,
  type ModuleSpecType,
  type ModuleSpecUnion,
} from './types.ts';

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

/** `<Name>Spec.swift`: the records, enums, the protocol and its glue. */
export function swiftSpec(
  spec: ModuleSpec,
  { source = `${spec.name}.native.ts`, imports = ['BakeNativeKit'] }: { source?: string; imports?: string[] } = {},
): string {
  const L: string[] = [];
  L.push(specHeader('//', source));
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
    L.push(
      `      BakeNativeGenerated.${m.kind === 'asyncFunction' ? 'asyncFunction' : 'function'}(${q(m.name)}, [${params}], returns: ${ret}) { args in\n`,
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
