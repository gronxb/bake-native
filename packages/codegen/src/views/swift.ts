import { swiftBakeNativeImports } from '../specs/swift.ts';
import {
  cppType,
  upperFirst,
  viewBanner,
  viewDoc,
  viewSnake,
  type ViewCommand,
  type ViewSpec,
  type ViewValueType,
} from './types.ts';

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

/** A command argument as the interop closure hands it (C types) -> the Swift type. */
const swiftFromInterop = (t: ViewValueType, x: string): string =>
  t.kind === 'enum' ? `${t.name}(rawValue: Int(${x})) ?? .${swiftCase(t.cases[0]!)}` : x;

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

export function swiftView(v: ViewSpec, source: string): string {
  const L = [viewBanner('//', v, source)];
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
  L.push(viewDoc('', v.doc) + `open class ${v.name}ViewSpec<V: AnyObject>: BakeNativeNativeView<V> {`);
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
    L.push(viewDoc('  ', p.doc) + `  open func set${upperFirst(p.name)}(_ view: V, _ value: ${T}) {}`);
  }
  L.push(`  open func propsUpdated(_ view: V) {}`);
  L.push('');
  L.push(`  // MARK: commands (main thread; settle the promise once, from any thread)`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `${p.name}: ${swiftType(p.type)}`).join(', ');
    L.push(
      viewDoc('  ', c.doc) +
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
      L.push(viewDoc('  ', e.doc) + `  public nonisolated final func ${name}(_ view: V, _ event: ${e.payload.name}) {`);
      L.push(
        `    emit(view, event: ${slot}, [${e.payload.fields.map((f, i) => swiftEncode(f.type, i, `event.${f.name}`)).join(', ')}])`,
      );
      L.push(`  }`);
    } else {
      L.push(
        viewDoc('  ', e.doc) + `  public nonisolated final func ${name}(_ view: V) { emit(view, event: ${slot}, []) }`,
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

/** Swift (interop mode, internal): the C++ table of command entry points, filled with thunks. */
export function swiftInterop(v: ViewSpec, source: string): string {
  const ns = `bake.views.${viewSnake(v.name)}.apple`;
  const L = [viewBanner('//', v, source)];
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
export function appleHeader(v: ViewSpec, source: string): string {
  const L = [viewBanner('//', v, source)];
  L.push(`// What ${v.name}ViewInterop.swift sees of the JSI glue: one C function pointer per command and the`);
  L.push(`// install call. C++ only (empty to C, so a plain-Swift client scanning the module sees nothing).`);
  L.push(`#pragma once`);
  L.push(`#ifdef __cplusplus`);
  L.push(`#include <cstddef>`);
  L.push(`#include <cstdint>`);
  L.push('');
  L.push(`namespace bake::views::${viewSnake(v.name)}::apple {`);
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
  L.push(`}  // namespace bake::views::${viewSnake(v.name)}::apple`);
  L.push(`#endif`);
  return L.join('\n') + '\n';
}

/** C++ (Apple): `Commands` over the table, and the install. */
export function appleCpp(v: ViewSpec, source: string): string {
  const ns = viewSnake(v.name);
  const L = [viewBanner('//', v, source)];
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
