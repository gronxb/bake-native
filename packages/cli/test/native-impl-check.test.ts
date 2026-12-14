import assert from 'node:assert/strict';
import { test } from 'vitest';
import { implementationIssues, parseModuleSpec, stripComments } from '@bake-native/codegen';

const SPEC = parseModuleSpec(
  `import type { NativeModule, Unsubscribe } from '@bake-native/core';
export interface Vibration extends NativeModule {
  readonly supported: boolean;
  vibrate(pattern: number[]): void;
  stopAll(): Promise<void>;
  onBuzz(listener: (n: number) => void): Unsubscribe;
}`,
  'Vibration.native.ts',
);

const swift = (body) => [
  {
    path: 'Vibration.swift',
    text: `import BakeNativeKit\npublic final class VibrationModule: VibrationSpec {\n${body}\n}\n`,
  },
];

test('a Swift implementation with every member matches', () => {
  assert.deepEqual(
    implementationIssues(
      SPEC,
      swift(`
  public var supported: Bool { true }
  public func vibrate(pattern: [Double]) throws {}
  public func stopAll() async throws {}
  public func onBuzz(emit: @escaping @Sendable (Double) -> Void) throws -> BakeNativeSubscription { fatalError() }`),
      'ios',
    ),
    [],
  );
});

test('members may live in extensions and other files', () => {
  const files = [
    {
      path: 'Vibration.swift',
      text: 'public final class VibrationModule {}\nextension VibrationModule: VibrationSpec { public let supported = true }\n',
    },
    {
      path: 'Vibration+Play.swift',
      text: 'extension VibrationModule {\n  public func vibrate(pattern: [Double]) {}\n  public func stopAll() async {}\n  public func onBuzz(emit: @escaping (Double) -> Void) -> BakeNativeSubscription { fatalError() }\n}\n',
    },
  ];
  assert.deepEqual(implementationIssues(SPEC, files, 'mac'), []);
});

test('a missing member names the contract line; a commented-out one does not count', () => {
  const issues = implementationIssues(
    SPEC,
    swift(`
  public var supported: Bool { true }
  // public func vibrate(pattern: [Double]) {}
  public func stopAll() async throws {}
  public func onBuzz(emit: @escaping @Sendable (Double) -> Void) throws -> BakeNativeSubscription { fatalError() }`),
    'ios',
  );
  assert.equal(issues.length, 1);
  assert.match(
    issues[0].message,
    /Vibration\.vibrate \(function\) is not implemented: the contract declares `func vibrate\(pattern: \[Double\]\) throws`/,
  );
});

test('a type that does not adopt the contract is refused first', () => {
  const issues = implementationIssues(
    SPEC,
    [{ path: 'Vibration.swift', text: 'public final class VibrationModule: BakeNativeModule {}\n' }],
    'ios',
  );
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /conforms to VibrationSpec/);
});

test('Kotlin and Rust', () => {
  const kt = [
    {
      path: 'Vibration.kt',
      text: `package p
class VibrationModule(private val play: (List<Double>) -> Unit) : VibrationSpec() {
    override val supported = true
    override fun vibrate(pattern: List<Double>) = play(pattern)
    override suspend fun stopAll() {}
}
`,
    },
  ];
  const k = implementationIssues(SPEC, kt, 'android');
  assert.deepEqual(
    k.map((i) => i.message),
    [
      'Vibration.onBuzz (event) is not implemented: the contract declares `abstract fun onBuzz(emit: (Double) -> Unit): BakeNativeSubscription`',
    ],
  );
  assert.match(
    implementationIssues(
      SPEC,
      [{ path: 'Vibration.kt', text: 'class VibrationModule : BakeNativeModule()\n' }],
      'android',
    )[0].message,
    /class VibrationModule\(\.\.\.\) : VibrationSpec\(\)/,
  );
  const rs = [
    {
      path: 'vibration.rs',
      text: `use crate::*;
pub struct Vib;
impl VibrationSpec for Vib {
    fn supported(&self) -> bool { true }
    fn vibrate(&self, pattern: Vec<f64>) -> Result<(), ModuleError> { Ok(()) }
    fn stop_all(&self) -> Result<(), ModuleError> { Ok(()) }
    fn on_buzz(&self, emit: Box<dyn Fn(f64) + Send + Sync>) -> Result<Subscription, ModuleError> { todo!() }
}
`,
    },
  ];
  assert.deepEqual(implementationIssues(SPEC, rs, 'windows'), []);
  // Rust names are the generator's snake_case (getInitialURLSync -> get_initial_url_sync).
  const url = parseModuleSpec(
    `import type { NativeModule } from '@bake-native/core';
export interface Links extends NativeModule { getInitialURLSync(): string | null }`,
    'Links.native.ts',
  );
  assert.deepEqual(
    implementationIssues(
      url,
      [
        {
          path: 'links.rs',
          text: 'impl LinksSpec for L { fn get_initial_url_sync(&self) -> Result<Option<String>, ModuleError> { Ok(None) } }',
        },
      ],
      'windows',
    ),
    [],
  );
});

test('a Kotlin constructor with a default lambda still adopts the contract', () => {
  const kt = [
    {
      path: 'Share.kt',
      text: `class VibrationModule(
    private val context: Context,
    private val start: (Context, Intent) -> Unit = { c, i -> c.startActivity(i) },
) : VibrationSpec() {
    override val supported = true
    override fun vibrate(pattern: List<Double>) {}
    override suspend fun stopAll() {}
    override fun onBuzz(emit: (Double) -> Unit): BakeNativeSubscription = TODO()
}
`,
    },
  ];
  assert.deepEqual(implementationIssues(SPEC, kt, 'android'), []);
});

test('no files, or a target without a language, is not this check', () => {
  assert.deepEqual(implementationIssues(SPEC, [], 'ios'), []);
  assert.deepEqual(implementationIssues(SPEC, swift(''), 'web'), []);
});

test('comments and strings are stripped', () => {
  assert.equal(stripComments('a /* func x( */ b // func y(\n"func z("'), 'a   b \n""');
});
