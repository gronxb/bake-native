import assert from 'node:assert/strict';
import { test } from 'vitest';
import { findHiddenApis } from './hidden.ts';

const lines = (file: string, text: string) => findHiddenApis(file, text).map((f) => f.line);

test('@TargetApi hides a function and its callers', () => {
  assert.deepEqual(lines('A.kt', 'import android.annotation.TargetApi\n\n@TargetApi(30)\nfun a() {}'), [1, 3]);
  assert.deepEqual(lines('A.kt', '@android.annotation.TargetApi(30) fun a() {}'), [1]);
  assert.deepEqual(lines('A.kt', '@RequiresApi(30)\nfun a() {}'), []);
});

test('@SuppressLint with NewApi or InlinedApi', () => {
  assert.deepEqual(lines('A.kt', '\n@SuppressLint("NewApi")'), [2]);
  assert.deepEqual(lines('A.kt', '@file:SuppressLint("MissingPermission", "InlinedApi")'), [1]);
  assert.deepEqual(lines('A.java', '@SuppressLint({\n  "MissingPermission",\n  "NewApi"\n})'), [1]);
  assert.deepEqual(lines('A.kt', '@SuppressLint("all")'), [1]);
  assert.deepEqual(lines('A.kt', '@SuppressLint("MissingPermission")\n@SuppressLint("SetJavaScriptEnabled")'), []);
});

test('@Suppress and @SuppressWarnings work for Lint too', () => {
  assert.deepEqual(lines('A.kt', '@Suppress("DEPRECATION", "NewApi")'), [1]);
  assert.deepEqual(lines('A.java', '@SuppressWarnings("InlinedApi")'), [1]);
  assert.deepEqual(lines('A.kt', '@Suppress("DEPRECATION")'), []);
});

test('//noinspection with NewApi or InlinedApi', () => {
  assert.deepEqual(lines('A.kt', 'x()\n    //noinspection NewApi\n    y()'), [2]);
  assert.deepEqual(lines('A.kt', '// noinspection MissingPermission,AndroidLintInlinedApi'), [1]);
  assert.deepEqual(lines('A.kt', '//noinspection MissingPermission'), []);
});

test('tools:ignore with NewApi or InlinedApi', () => {
  assert.deepEqual(lines('res/values/themes.xml', '<item\n  tools:ignore="NewApi">x</item>'), [2]);
  assert.deepEqual(lines('AndroidManifest.xml', '<a tools:ignore="HardcodedText,InlinedApi"/>'), [1]);
  assert.deepEqual(lines('AndroidManifest.xml', '<a tools:ignore="all"/>'), [1]);
  assert.deepEqual(
    lines('AndroidManifest.xml', '<application tools:targetApi="tiramisu" tools:ignore="HardcodedText"/>'),
    [],
  );
});

test('Lint settings that name one of the checks', () => {
  assert.deepEqual(lines('app/build.gradle.kts', 'lint {\n  disable += "NewApi"\n}'), [2]);
  assert.deepEqual(lines('app/lint.xml', '<lint>\n<issue id="InlinedApi" severity="ignore"/></lint>'), [2]);
  assert.deepEqual(lines('app/build.gradle.kts', 'lint { disable += "MissingPermission" }'), []);
});
