import assert from 'node:assert/strict';
import { test } from 'vitest';
import { testLibrariesIn } from './published.ts';

/** A zip of stored files. The CLI's writer needs built packages, and this test also runs before the build. */
function writeZip(files: Record<string, Buffer | string>): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [file, content] of Object.entries(files)) {
    const name = Buffer.from(file);
    const data = Buffer.from(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    directory.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...directory, end]);
}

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

test('the dump of our parity5 test host is found', () => {
  assert.deepEqual(testLibrariesIn(aar(jar('com/bakenative/ParityLayoutDumpKt.class')), {}), [
    'The dump of parity5 is only for tests, but classes.jar names it',
  ]);
});

test('an AAR without classes does not pass', () => {
  assert.deepEqual(testLibrariesIn(writeZip({ 'AndroidManifest.xml': '' }), {}), ['The AAR has no classes.jar']);
});
