// Native module specs (docs/design/native-module-specs.md): the TS reader, the schema strings
// every host writes, the generated contracts, and the errors for what a spec cannot say. The
// generated Swift, Kotlin and Rust are compiled and run by each host's tests (ProbeSpec), from the
// checked-in output `node tools/native-specs.ts --check` keeps current.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dtsMembers, kotlinSpec, moduleSchema, parseModuleSpec, rustSpec, swiftSpec } from '@bake-native/codegen';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const head = "import type { Int, NativeModule } from '@bake-native/core';\n";
const parse = (body, file = 'M.native.ts') => parseModuleSpec(head + body, file);
const sorted = (o) =>
  JSON.stringify(o, (k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
  );

test('a module spec shared by React and Octane generates the same host contract', () => {
  const contract = 'export interface Counter extends NativeModule { value(): Int }';
  const schema = (source) =>
    moduleSchema(
      parseModuleSpec(`import type { Int, NativeModule } from '${source}';\n${contract}`, 'Counter.native.ts'),
    );
  const shared = schema('@bake-native/core');
  assert.deepEqual(schema('@bake-native/react'), shared);
  assert.deepEqual(schema('@bake-native/octane'), shared);
  assert.throws(
    () => schema('octapus-js/native'), // bake-legacy-name
    /Counter\.native\.ts:1:.*bake module upgrade <module>.*@bake-native\/core/,
  );
});

test('the first-party and brownfield specs give the schema their hosts wrote, character for character', () => {
  // tests/native-specs/host-schema-before-specs.json: written by the iOS host from the DSL modules
  // before specs; the member signature hashes of OTA compatibility come from these strings.
  const host = JSON.parse(readFileSync(join(repo, 'tests/native-specs/host-schema-before-specs.json'), 'utf8'));
  const specs = [
    ...readdirSync(join(repo, 'registry/modules')).map((d) => join(repo, 'registry/modules', d)),
    join(repo, 'native/specs'),
    ...readdirSync(join(repo, 'examples/brownfield-embed/native')).map((d) =>
      join(repo, 'examples/brownfield-embed/native', d),
    ),
  ].flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => f.endsWith('.native.ts'))
      .map((f) => [f, readFileSync(join(dir, f), 'utf8')])
      .filter(([, text]) => !/\bextends\s+NativeView\b/.test(text)),
  );
  const schemas = new Map(
    specs.map(([file, text]) => {
      const spec = parseModuleSpec(text, file);
      return [spec.name, moduleSchema(spec)];
    }),
  );
  // Share's outcome gained `copied` (the web's fallback to the clipboard) when it became a spec.
  const before = structuredClone(host.modules.find((m) => m.name === 'Share'));
  before.members[0].returns = "{ action: 'shared' | 'dismissed' | 'copied' }";
  // Linking 2.1.0 added two members after the existing ones, which keep their strings.
  const linking = structuredClone(host.modules.find((m) => m.name === 'Linking'));
  linking.members.push(
    { kind: 'asyncFunction', name: 'openSettings', parameters: [], returns: 'void' },
    { kind: 'asyncFunction', name: 'openNotificationSettings', parameters: [], returns: 'void' },
  );
  // Haptics dropped the redundant `supported` constant in favor of NativeModuleRegistry.get('Haptics').
  const haptics = structuredClone(host.modules.find((m) => m.name === 'Haptics'));
  haptics.members = haptics.members.filter((m) => m.name !== 'supported');
  for (const historical of host.modules) {
    const want =
      historical.name === 'Share'
        ? before
        : historical.name === 'Linking'
          ? linking
          : historical.name === 'Haptics'
            ? haptics
            : historical;
    assert.equal(sorted(schemas.get(want.name)), sorted(want), want.name);
  }
});

test('sync, async, constants, optional parameters, records, enums and nullables', () => {
  const s = parse(`
/** A point. */
export interface Point { x: number; label?: string; tag: string | null }
export type Mode = 'fast' | 'slow-and-steady';
/**
 * Docs.
 * @throws E_X when x
 */
export interface M extends NativeModule {
  readonly limit: Int;
  /** Moves it. */
  move(p: Point, by?: number): Point;
  modes(): Mode[];
  load(id: string): Promise<Record<string, unknown> | null>;
  done(): Promise<void>;
}`);
  assert.equal(s.name, 'M');
  assert.deepEqual(s.throws, ['E_X when x']);
  assert.deepEqual(
    s.members.map((m) => [m.name, m.kind]),
    [
      ['limit', 'constant'],
      ['move', 'function'],
      ['modes', 'function'],
      ['load', 'asyncFunction'],
      ['done', 'asyncFunction'],
    ],
  );
  const schema = moduleSchema(s);
  assert.deepEqual(schema.members[1], {
    name: 'move',
    kind: 'function',
    parameters: [
      { name: 'p', type: '{ x: number; label?: string | null; tag?: string | null }', optional: false },
      { name: 'by', type: 'number', optional: true },
    ],
    returns: '{ x: number; label?: string | null; tag?: string | null }',
  });
  assert.equal(schema.members[2].returns, "('fast' | 'slow-and-steady')[]");
  assert.equal(schema.members[3].returns, 'Record<string, unknown> | null');
  assert.equal(schema.members[4].returns, 'void');
  const swift = swiftSpec(s);
  assert.match(
    swift,
    /public enum Mode: String, BakeNativeEnum, Sendable \{\n  case fast\n  case slowAndSteady = "slow-and-steady"\n\}/,
  );
  assert.match(swift, /public protocol MSpec: BakeNativeModule \{/);
  assert.match(swift, /  var limit: Int \{ get \}/);
  assert.match(swift, /  func move\(p: Point, by: Double\?\) throws -> Point/);
  assert.match(swift, /  func load\(id: String\) async throws -> \[String: BakeNativeAny\]\?/);
  assert.match(swift, /  func done\(\) async throws\n/);
  assert.match(swift, /- Throws: `E_X`: when x/);
  const kt = kotlinSpec(s, 'p');
  assert.match(
    kt,
    /enum class Mode\(val raw: String\) \{\n    FAST\("fast"\),\n    SLOW_AND_STEADY\("slow-and-steady"\),/,
  );
  assert.match(
    kt,
    /data class Point\(\n    val x: Double,\n    val label: String\? = null,\n    val tag: String\? = null,\n\)/,
  );
  assert.match(kt, /abstract class MSpec : BakeNativeSpecModule\("M"\) \{/);
  assert.match(kt, /abstract val limit: Long/);
  assert.match(kt, /abstract suspend fun load\(id: String\): Map<String, Any\?>\?/);
  const rs = rustSpec(s);
  assert.match(rs, /pub enum Mode \{ Fast = "fast", SlowAndSteady = "slow-and-steady" \}/);
  assert.match(rs, /pub trait MSpec: Send \+ Sync \+ 'static \{/);
  assert.match(rs, /fn r#move\(&self, p: Point, by: Option<f64>\) -> Result<Point, ModuleError>;/);
  assert.match(rs, /fn load\(&self, id: String\) -> Result<Option<HashMap<String, Any>>, ModuleError>;/);
  assert.match(rs, /pub fn m_module<T: MSpec>\(module: T\) -> Arc<dyn NativeModule>/);
});

test('events: onX(listener) -> Unsubscribe in the schema, the contracts of every language and the d.ts', () => {
  const s = parseModuleSpec(
    `import type { Int, NativeModule, Unsubscribe } from '@bake-native/core';
export interface Level { percent: Int; charging: boolean }
export interface M extends NativeModule {
  /** Each new level. */
  onLevel(listener: (level: Level) => void): Unsubscribe;
  onTick(listener: (n: Int) => void): () => void;
  onPing(listener: () => void): Unsubscribe;
  read(): Level;
}
`,
    'M.native.ts',
  );
  assert.deepEqual(
    s.members.map((m) => [m.name, m.kind, m.returns.t]),
    [
      ['onLevel', 'event', 'record'],
      ['onTick', 'event', 'int'],
      ['onPing', 'event', 'void'],
      ['read', 'function', 'record'],
    ],
  );
  const schema = moduleSchema(s);
  assert.deepEqual(schema.members[0], {
    name: 'onLevel',
    kind: 'event',
    parameters: [],
    returns: '{ percent: number; charging: boolean }',
  });
  assert.deepEqual(schema.members[2], { name: 'onPing', kind: 'event', parameters: [], returns: 'void' });

  const kt = kotlinSpec(s, 'p');
  assert.match(kt, /import com\.bakenative\.modules\.BakeNativeSubscription/);
  assert.match(kt, /abstract fun onLevel\(emit: \(Level\) -> Unit\): BakeNativeSubscription/);
  assert.match(kt, /abstract fun onPing\(emit: \(\) -> Unit\): BakeNativeSubscription/);
  assert.match(
    kt,
    /BakeNativeGenerated\.event\("onLevel", "\{ percent: number; charging: boolean \}"\) \{ emit -> onLevel \{ jsValue -> emit\(jsValue\.toJS\(\)\) \} \}/,
  );
  assert.match(
    kt,
    /BakeNativeGenerated\.event\("onTick", "number"\) \{ emit -> onTick \{ jsValue -> emit\(jsValue\.toDouble\(\)\) \} \}/,
  );
  assert.match(kt, /BakeNativeGenerated\.event\("onPing", "void"\) \{ emit -> onPing \{ emit\(null\) \} \}/);

  const rs = rustSpec(s);
  assert.match(
    rs,
    /fn on_level\(&self, emit: Box<dyn Fn\(Level\) \+ Send \+ Sync>\) -> Result<Subscription, ModuleError>;/,
  );
  assert.match(rs, /fn on_ping\(&self, emit: Box<dyn Fn\(\) \+ Send \+ Sync>\) -> Result<Subscription, ModuleError>;/);
  assert.match(
    rs,
    /definition\.event::<Level>\("onLevel", move \|sink: EventSink\| module\.on_level\(Box::new\(move \|value: Level\| sink\.emit\(value\)\)\)\);/,
  );
  assert.match(
    rs,
    /definition\.event::<\(\)>\("onPing", move \|sink: EventSink\| module\.on_ping\(Box::new\(move \|\| sink\.emit\(\(\)\)\)\)\);/,
  );

  const sw = swiftSpec(s);
  assert.match(sw, /func onLevel\(emit: @escaping @Sendable \(Level\) -> Void\) throws -> BakeNativeSubscription/);
  assert.match(
    sw,
    /BakeNativeGenerated\.event\("onLevel", returns: .*\) \{ emit in try self\.onLevel\(emit: \{ value in emit\(value\.toJS\(\)\) \}\) \}/,
  );

  assert.match(
    dtsMembers(s),
    /onLevel\(listener: \(value: \{ percent: number; charging: boolean \}\) => void\): \(\) => void;/,
  );
  assert.match(dtsMembers(s), /onPing\(listener: \(\) => void\): \(\) => void;/);
});

test('what a spec cannot say is an error naming the line and what to write instead', () => {
  const bad = (body, re, file) =>
    assert.throws(
      () => parse(body, file),
      (e) => e.code === 'module-spec' && re.test(e.message),
      body,
    );
  bad(
    'export interface M extends NativeModule { f(cb: (x: number) => void): void }',
    /M\.f: a member that takes a listener is an event: name it on<Something>/,
  );
  bad(
    'export interface M extends NativeModule { onX(cb: (x: number) => void): void }',
    /M\.onX: an event returns Unsubscribe/,
  );
  bad(
    'export interface M extends NativeModule { onX(a: number): Unsubscribe }',
    /M\.onX: an event is onX\(listener: \(value: T\) => void\): Unsubscribe/,
  );
  bad(
    'export interface M extends NativeModule { onX(cb: (a: number, b: number) => void): Unsubscribe }',
    /the listener takes one value/,
  );
  bad(
    'export interface M extends NativeModule { onX(cb: (a: number) => string): Unsubscribe }',
    /the listener returns void/,
  );
  bad(
    'export interface M extends NativeModule { onX(cb: (a?: number) => void): Unsubscribe }',
    /the listener's value is not optional/,
  );
  bad(
    'export interface M extends NativeModule { f(): (x: number) => void }',
    /a function type is only an event's listener/,
  );
  bad('export interface M extends NativeModule { f(b: ArrayBuffer): void }', /ArrayBuffer is not supported yet/);
  bad('export interface M extends NativeModule { f(): M }', /cannot return a module instance/);
  bad('export interface M extends NativeModule { f(): string | number }', /unions are only T \| null/);
  bad("export interface M extends NativeModule { f(): 'a' | 'b' }", /name the union: export type X = 'a' \| 'b'/);
  bad('export interface M extends NativeModule { f(): { a: string } }', /declare it as an exported interface/);
  bad('export interface M extends NativeModule { f(): any }', /use unknown instead of any/);
  bad('export interface M extends NativeModule { f(): Thing }', /unknown type Thing/);
  bad('export interface M extends NativeModule { x: number }', /mark it readonly/);
  bad(
    'export interface M extends NativeModule { f(a?: number, b: number): void }',
    /required parameter cannot follow an optional/i,
  );
  bad('export interface M extends NativeModule { f(): void; f(): void }', /declared twice \(no overloads\)/);
  bad(
    'export interface M extends NativeModule { f(a: number, b: number, c: number, d: number): void }',
    /at most 3 parameters; pass a record/,
  );
  bad(
    'export interface M extends NativeModule { /** @ui */ f(): void }',
    /@ui is gone: the spec says only sync or async/,
  );
  for (const member of ['then', 'toJSON'])
    bad(`export interface M extends NativeModule { ${member}(): string }`, /used by the generated code/);
  bad('export interface M extends NativeModule { definition(): void }', /"definition" is used by the generated code/);
  bad(
    'export interface M extends NativeModule { f(): void }\nexport interface N extends NativeModule { g(): void }',
    /exactly one module/,
  );
  bad(
    'export interface M extends NativeModule { f(): void }',
    /the module is M, so the file is M\.native\.ts \(not X\.native\.ts\)/,
    'X.native.ts',
  );
  bad(
    'export const x = 1;\nexport interface M extends NativeModule { f(): void }',
    /only exported interfaces, string unions and tagged unions/,
  );
  // Tagged unions: one string-literal tag in every case, object types written in place.
  const M = '\nexport interface M extends NativeModule { f(e: E): void }';
  bad(
    `export type E = { a: string } | { b: number };${M}`,
    /E: a tagged union needs one field that is a string literal in every case/,
  );
  bad(
    `export type E = { type: 'a'; kind: 'x' } | { type: 'b'; kind: 'y' };${M}`,
    /E: type and kind are string literals in every case; a tagged union has one tag/,
  );
  bad(`export type E = { type: 'a' } | { type: 'a'; x: number };${M}`, /E: two cases have the tag type: 'a'/);
  bad(`export type E = { type?: 'a' } | { type: 'b' };${M}`, /E\.type: the tag is in every case: remove the \?/);
  bad(
    `export interface P { x: number }\nexport type E = { type: 'a' } | P;${M}`,
    /every case of a tagged union is an object type written in place/,
  );
  bad(
    `export type E = { type: 'a'; x: number };${M}`,
    /one object type is a record: declare it as an exported interface/,
  );
  bad(
    `export type E = { type: 'a' } | { type: 'b'; mode: 'on' };${M}`,
    /E\.b\.mode: a literal type is only an enum's value/,
  );
  bad(`export type E = { type: 'a' } | { type: 'b'; fun: number };${M}`, /E\.b\.fun: "fun" is a keyword/);
  bad(
    `export type E = { type: 'not-a' } | { type: 'notA' };${M}`,
    /E: 'notA' and 'not-a' give the same Swift case \(notA\)/,
  );
  bad(
    `export type E = { type: 'type-script' } | { type: 'b' };${M}`,
    /'type-script' gives the Swift case typeScript, a name the generated code uses/,
  );
  bad(
    `export interface Point { x: number }\nexport type E = { type: 'point' } | { type: 'b' };${M}`,
    /'point' gives the Kotlin case class Point, which would hide the spec's Point/,
  );
  bad(`export type E<T> = { type: 'a' } | { type: 'b' };${M}`, /E: generic types are not supported/);
  bad(
    "export interface M extends NativeModule { f(): { type: 'a' } | { type: 'b' } }",
    /name the tagged union: export type X/,
  );
  assert.throws(
    () => parseModuleSpec("import { x } from 'y';\nexport interface M extends NativeModule {}", 'M.native.ts'),
    /Import spec types from '@bake-native\/core'/,
  );
});

test('tagged unions: a Swift enum, a Kotlin sealed interface, a Rust enum and the TypeScript union', () => {
  const s = parse(
    `export interface P { x: number }
/** What happened. */
export type Change =
  | { type: 'started' }
  | { type: 'moved-to'; to: P; by?: Int };
export interface M extends NativeModule {
  apply(c: Change): Change | null;
  history(): Promise<Change[]>;
  onChange(listener: (c: Change) => void): Unsubscribe;
}`.replace('import type { Int, NativeModule }', 'import type { Int, NativeModule, Unsubscribe }'),
  );
  const ts = "{ type: 'started' } | { type: 'moved-to'; to: { x: number }; by?: number | null }";
  assert.deepEqual(s.unions, [
    {
      name: 'Change',
      tag: 'type',
      doc: 'What happened.',
      cases: [
        { value: 'started', fields: [], doc: '' },
        {
          value: 'moved-to',
          fields: [
            { name: 'to', type: { t: 'record', name: 'P' }, optional: false, doc: '' },
            { name: 'by', type: { t: 'nullable', of: { t: 'int' } }, optional: true, doc: '' },
          ],
          doc: '',
        },
      ],
    },
  ]);
  assert.deepEqual(
    moduleSchema(s).members.map((m) => [m.name, m.parameters.map((p) => p.type), m.returns]),
    [
      ['apply', [ts], `${ts} | null`],
      ['history', [], `(${ts})[]`],
      ['onChange', [], ts],
    ],
  );
  const swift = swiftSpec(s);
  assert.match(
    swift,
    /public enum Change: BakeNativeValueConvertible, Sendable, Equatable \{\n  case started\n  case movedTo\(to: P, by: Int\? = nil\)\n/,
  );
  assert.match(
    swift,
    /public enum Tag: String, BakeNativeEnum, Sendable \{\n    case started\n    case movedTo = "moved-to"\n  \}/,
  );
  assert.match(swift, /let tag: Tag = try BakeNativeGenerated\.field\(o, "type", of: Self\.self\)/);
  assert.match(
    swift,
    /case \.movedTo: return \.movedTo\(to: try BakeNativeGenerated\.field\(o, "to", of: Self\.self\), by: try BakeNativeGenerated\.field\(o, "by", of: Self\.self\)\)/,
  );
  assert.match(
    swift,
    /case let \.movedTo\(to, by\):\n      o\["type"\] = "moved-to"\n      BakeNativeGenerated\.put\(&o, "to", to\)\n      BakeNativeGenerated\.put\(&o, "by", by\)/,
  );
  assert.match(swift, /func apply\(c: Change\) throws -> Change\?/);
  assert.match(swift, /func onChange\(emit: @escaping @Sendable \(Change\) -> Void\) throws -> BakeNativeSubscription/);
  const kotlin = kotlinSpec(s, 'p');
  assert.match(kotlin, /sealed interface Change \{\n    fun toJS\(\): Map<String, Any\?>\n/);
  assert.match(
    kotlin,
    /data object Started : Change \{\n        override fun toJS\(\): Map<String, Any\?> = mapOf\("type" to "started"\)/,
  );
  assert.match(kotlin, /data class MovedTo\(\n        val to: P,\n        val by: Long\? = null,\n    \) : Change \{/);
  assert.match(kotlin, /"moved-to" -> MovedTo\(/);
  assert.match(kotlin, /abstract fun apply\(c: Change\): Change\?/);
  assert.match(kotlin, /abstract fun onChange\(emit: \(Change\) -> Unit\): BakeNativeSubscription/);
  const rust = rustSpec(s);
  assert.match(
    rust,
    /js_union! \{\n    \/\/\/ What happened\.\n    \/\/\/ Tagged by `type`\.\n    pub enum Change \["type"\] \{\n        Started = "started" \{\},\n        MovedTo = "moved-to" \{ to: P, by: Option<i64> \},\n    \}/,
  );
  assert.match(rust, /fn apply\(&self, c: Change\) -> Result<Option<Change>, ModuleError>;/);
  assert.match(rust, /fn on_change\(&self, emit: Box<dyn Fn\(Change\) \+ Send \+ Sync>\)/);
  assert.match(
    dtsMembers(s),
    new RegExp(`apply\\(c: ${ts.replace(/[{}()|?[\]]/g, '\\$&')}\\): ${ts.replace(/[{}()|?[\]]/g, '\\$&')} \\| null;`),
  );
});

test('keyword names are escaped in each language', () => {
  const s = parse(
    "export type Kind = 'default' | 'in';\nexport interface M extends NativeModule { default(type: Kind, object?: string): void; fun(): Promise<void> }",
  );
  assert.match(swiftSpec(s), /func `default`\(type: Kind, object: String\?\) throws/);
  assert.match(swiftSpec(s), /case `default`\n  case `in`/);
  assert.match(kotlinSpec(s, 'p'), /abstract fun default\(type: Kind, `object`: String\?\)/);
  assert.match(kotlinSpec(s, 'p'), /abstract suspend fun `fun`\(\)/);
  assert.match(rustSpec(s), /fn default\(&self, r#type: Kind, object: Option<String>\) -> Result<\(\), ModuleError>;/);
});

test('module binding export const <Name> = NativeModuleRegistry.getEnforcing<<Name>>(...) is accepted and validated', () => {
  const s = parse(
    "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
      'export interface M extends NativeModule { ping(): void }\n' +
      "export const M = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<M>('M');",
  );
  assert.equal(s.name, 'M');
  assert.deepEqual(
    s.members.map((m) => m.name),
    ['ping'],
  );
  // Also valid without the /* @__PURE__ */ annotation.
  assert.equal(
    parse(
      "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
        'export interface M extends NativeModule { ping(): void }\n' +
        "export const M = NativeModuleRegistry.getEnforcing<M>('M');",
    ).name,
    'M',
  );
  assert.throws(
    () => parse('export interface M extends NativeModule { ping(): void }\nexport const M = {};'),
    /only exported interfaces, string unions and tagged unions/,
  );
  assert.throws(
    () => parse('export interface M extends NativeModule { ping(): void }\nexport declare const M: M;'),
    /NativeModuleRegistry\.getEnforcing/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface M extends NativeModule { ping(): void }\n' +
          "export const M = NativeModuleRegistry.get<M>('M');",
      ),
    /top-level `get\(\)` runs during first-screen baking/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface M extends NativeModule { ping(): void }\n' +
          "export const Other = NativeModuleRegistry.getEnforcing<M>('M');",
      ),
    /NativeModuleRegistry\.getEnforcing<M>\('M'\)/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface Other { x: string }\n' +
          'export interface M extends NativeModule { ping(): void }\n' +
          "export const M = NativeModuleRegistry.getEnforcing<Other>('M');",
      ),
    /NativeModuleRegistry\.getEnforcing<M>\('M'\)/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface M extends NativeModule { ping(): void }\n' +
          "export const M = NativeModuleRegistry.getEnforcing<M>('Other');",
      ),
    /NativeModuleRegistry\.getEnforcing<M>\('M'\)/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface M extends NativeModule { ping(): void }\n' +
          "export const M = NativeModuleRegistry.getEnforcing('M');",
      ),
    /NativeModuleRegistry\.getEnforcing<<Name>>/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface M extends NativeModule { ping(): void }\n' +
          "export const M = NativeModuleRegistry.getEnforcing<M>('M');\n" +
          "export const M = NativeModuleRegistry.getEnforcing<M>('M');",
      ),
    /at most one module binding/,
  );
});

test('@permission JSDoc tags on modules and members are parsed and validated', () => {
  const s = parse(
    `
    /**
     * Device tracker.
     * @permission location
     */
    export interface Tracker extends NativeModule {
      /**
       * Record audio note.
       * @permission microphone
       * @permission photos
       */
      record(): Promise<void>;
      ping(): void;
    }
  `,
    'Tracker.native.ts',
  );
  assert.deepEqual(s.permissions, ['location']);
  assert.deepEqual(s.members.find((m) => m.name === 'record')?.permissions, ['microphone', 'photos']);
  assert.equal(s.members.find((m) => m.name === 'ping')?.permissions, undefined);
  assert.throws(
    () =>
      parse('/** @permission 123bad */\nexport interface Bad extends NativeModule { ping(): void }', 'Bad.native.ts'),
    /@permission/,
  );
});

test('getEnforcing unsupported option parses throw/noop and enforces noop member soundness', () => {
  const noopSpec = parse(
    "import { NativeModuleRegistry, type NativeModule, type Unsubscribe } from '@bake-native/core';\n" +
      'export interface Feedback extends NativeModule {\n' +
      '  tap(style?: string): void;\n' +
      '  onPulse(listener: (level: number) => void): Unsubscribe;\n' +
      '}\n' +
      "export const Feedback = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Feedback>('Feedback', { unsupported: 'noop' } as const);",
    'Feedback.native.ts',
  );
  assert.equal(noopSpec.unsupported, 'noop');

  const throwSpec = parse(
    "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
      'export interface Strict extends NativeModule { value(): string }\n' +
      "export const Strict = NativeModuleRegistry.getEnforcing<Strict>('Strict', { unsupported: 'throw' });",
    'Strict.native.ts',
  );
  assert.equal(throwSpec.unsupported, 'throw');

  // Invalid option shapes/values fail closed.
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface Bad extends NativeModule { ping(): void }\n' +
          "export const Bad = NativeModuleRegistry.getEnforcing<Bad>('Bad', { unsupported: 'ignore' });",
        'Bad.native.ts',
      ),
    /`unsupported` must be `'throw'` or `'noop'/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface Bad extends NativeModule { ping(): void }\n' +
          "export const Bad = NativeModuleRegistry.getEnforcing<Bad>('Bad', { targets: ['ios'] });",
        'Bad.native.ts',
      ),
    /unknown getEnforcing option "targets"/,
  );

  // Soundness: noop rejects non-void sync functions, async functions, and constants.
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface NonVoid extends NativeModule { read(): string }\n' +
          "export const NonVoid = NativeModuleRegistry.getEnforcing<NonVoid>('NonVoid', { unsupported: 'noop' });",
        'NonVoid.native.ts',
      ),
    /NonVoid\.read: `unsupported: 'noop'` only supports sync void methods and onX events/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface AsyncMod extends NativeModule { save(): Promise<void> }\n' +
          "export const AsyncMod = NativeModuleRegistry.getEnforcing<AsyncMod>('AsyncMod', { unsupported: 'noop' });",
        'AsyncMod.native.ts',
      ),
    /AsyncMod\.save: `unsupported: 'noop'` only supports sync void methods and onX events/,
  );
  assert.throws(
    () =>
      parse(
        "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';\n" +
          'export interface ConstMod extends NativeModule { readonly version: string }\n' +
          "export const ConstMod = NativeModuleRegistry.getEnforcing<ConstMod>('ConstMod', { unsupported: 'noop' });",
        'ConstMod.native.ts',
      ),
    /ConstMod\.version: `unsupported: 'noop'` only supports sync void methods and onX events/,
  );
});
