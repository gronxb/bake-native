import assert from 'node:assert/strict';
import { parseSync } from '@tsrx/oxc/parser';
import { test } from 'vitest';
import { globalIssues } from '../src/fail-closed/globals.ts';

function findings(source: string) {
  const parsed = parseSync('app.tsx', source);
  assert.deepEqual(parsed.errors, []);
  return globalIssues(parsed.program).filter((i) => i.id === 'keyboard-avoidance-removed');
}

test('removed keyboard APIs point to local replacements through imports and patterns', () => {
  for (const source of [
    "import {Keyboard as K} from '@bake-native/react'; K?.['setAvoidanceMode']('auto')",
    "import * as N from '@bake-native/octane'; const {Keyboard: k} = N; k.setAvoidanceMode",
    "import * as N from '@bake-native/core'; const {setAvoidanceMode: set} = N['Keyboard']",
    "import {Keyboard} from 'react-native'; const k = Keyboard; k.setAvoidanceMode('manual')",
    "import * as N from '@bake-native/core'; const mode: N.KeyboardAvoidanceMode = 'auto'",
    "import * as N from '@bake-native/core'; type T = typeof N.Keyboard['setAvoidanceMode']",
    "import {Keyboard} from '@bake-native/core'; function f(){ k.setAvoidanceMode() } const k = Keyboard",
    "import type {KeyboardAvoidanceMode as Mode} from '@bake-native/core'",
    "import type * as N from '@bake-native/react'; type Mode = N.KeyboardAvoidanceMode",
  ]) {
    const issues = findings(source);
    assert.equal(issues.length, 1, source);
    assert.match(
      issues[0].message,
      /KeyboardAvoidingView.*KeyboardAwareScrollView.*KeyboardStickyView.*KeyboardToolbar/,
    );
  }
});

test('unrelated objects and shadowed imports still work', () => {
  assert.deepEqual(
    findings(`import {Keyboard as K} from '@bake-native/react';
    import * as N from '@bake-native/core';
    import {Keyboard} from './custom';
    K.dismiss(); Keyboard.setAvoidanceMode(); function local(K, N) {
      K.setAvoidanceMode(); const {setAvoidanceMode} = N.Keyboard;
    }`),
    [],
  );
});
