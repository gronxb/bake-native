import assert from 'node:assert/strict';
import { test } from 'vitest';
import { writeZip } from '../../packages/cli/src/build-android-package.ts';
import { testLibrariesIn } from './published.ts';

const jar = (name: string) => writeZip({ [name]: 'x' });
const aar = (classes: Buffer) => writeZip({ 'classes.jar': classes, 'AndroidManifest.xml': '<manifest/>' });
const ours = aar(jar('com/bakenative/BakeNativeRootView.class'));
const pom = (group: string, artifact: string) =>
  `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId></dependency>`;

test('a library that names none of our test libraries passes', () => {
  assert.deepEqual(testLibrariesIn(ours, { 'the POM': pom('androidx.fragment', 'fragment') }), []);
});

test('Compose in the POM, the Gradle module or the classes is found', () => {
  assert.deepEqual(testLibrariesIn(ours, { 'the POM': pom('androidx.compose.ui', 'ui') }), [
    'Jetpack Compose is only for tests, but the POM names it',
  ]);
  assert.match(testLibrariesIn(ours, { 'the Gradle module': '{"group":"androidx.compose"}' }).join(), /Gradle module/);
  assert.deepEqual(testLibrariesIn(aar(jar('androidx/compose/ui/Modifier.class')), {}), [
    'Jetpack Compose is only for tests, but classes.jar names it',
  ]);
});

test('an AAR without classes does not pass', () => {
  assert.deepEqual(testLibrariesIn(writeZip({ 'AndroidManifest.xml': '' }), {}), ['The AAR has no classes.jar']);
});
