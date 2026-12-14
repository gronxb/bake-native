import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { implementationIssues, stripComments } from '../src/impl-check.ts';
import { parseModuleSpec } from '../src/specs/parse.ts';

const SPEC_SOURCE = `
import type { NativeModule, Unsubscribe } from '@bake-native/core';

export interface Echo extends NativeModule {
  readonly version: string;
  ping(msg: string): string;
  onBeat(listener: (n: number) => void): Unsubscribe;
}
`;

describe('impl-check', () => {
  test('stripComments strips line comments, block comments, and string contents', () => {
    const cleaned = stripComments('/* func hidden() */ // func line()\nlet s = "func fake()";\nfunc real() {}');
    assert.ok(!cleaned.includes('hidden'));
    assert.ok(!cleaned.includes('line'));
    assert.ok(!cleaned.includes('fake'));
    assert.ok(cleaned.includes('func real()'));
  });

  test('implementationIssues validates Swift, Kotlin, and Rust implementations', () => {
    const spec = parseModuleSpec(SPEC_SOURCE, 'Echo.native.ts');

    assert.deepEqual(
      implementationIssues(
        spec,
        [
          {
            path: 'EchoModule.swift',
            text: 'public final class EchoModule: EchoSpec { let version = "1"\n func ping(msg: String) -> String { msg }\n func onBeat(emit: @escaping (Double) -> Void) -> BakeNativeSubscription { fatalError() } }',
          },
        ],
        'ios',
      ),
      [],
    );

    const missingSwift = implementationIssues(
      spec,
      [{ path: 'EchoModule.swift', text: 'public final class EchoModule: EchoSpec { let version = "1" }' }],
      'ios',
    );
    assert.equal(missingSwift.length, 2);
    assert.match(missingSwift[0]!.message, /Echo\.ping \(function\) is not implemented/);

    assert.deepEqual(
      implementationIssues(
        spec,
        [
          {
            path: 'EchoModule.kt',
            text: 'class EchoModule(val cb: () -> Unit = { }) : EchoSpec() { override val version = "1"\n override fun ping(msg: String) = msg\n override fun onBeat(emit: (Double) -> Unit) = TODO() }',
          },
        ],
        'android',
      ),
      [],
    );

    assert.deepEqual(
      implementationIssues(
        spec,
        [
          {
            path: 'echo.rs',
            text: 'impl EchoSpec for EchoModule { fn version(&self) -> String { "1".into() } fn ping(&self, m: String) -> Result<String, ModuleError> { Ok(m) } fn on_beat(&self, _e: Box<dyn Fn(f64) + Send + Sync>) -> Result<Subscription, ModuleError> { todo!() } }',
          },
        ],
        'windows',
      ),
      [],
    );

    const missingConformance = implementationIssues(
      spec,
      [{ path: 'echo.rs', text: 'pub struct EchoModule;' }],
      'windows',
    );
    assert.equal(missingConformance.length, 1);
    assert.match(missingConformance[0]!.message, /impl EchoSpec for YourType/);
  });
});
