// A Rust test of the desktop host must leave the clipboard and the screen of the person at this computer alone.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'vitest';
import { programNotes } from './check-program-notes.ts';

const repo = resolve(import.meta.dirname, '..');
const crate = join(repo, 'native/rust/crates/bake-host-gpui');
const files = ['src', 'tests'].flatMap((folder) =>
  readdirSync(join(crate, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.rs'))
    .map((file) => ({ file: `${folder}/${file}`, text: readFileSync(join(crate, folder, file), 'utf8') })),
);
/** Every `#[test]` with its body, without the code behind it. */
const tests = files.flatMap(({ text }) =>
  text
    .split(/^(?=[ \t]*#\[test\])/m)
    .slice(1)
    .map((body) => {
      const indent = /^[ \t]*/.exec(body)![0];
      return { name: /fn (\w+)/.exec(body)![1]!, body: body.split(new RegExp(`^${indent}}`, 'm'))[0]! };
    }),
);

test('a test that copies or pastes has a clipboard in memory, on every machine', () => {
  // The keys count with Ctrl or Cmd: (key, shift, ctrl, alt, meta).
  const uses = /"Clipboard"|Clipboard::|key_down_(?:with_modifiers|outcome)\("[cxv]", \w+, (?!false, false, false)/;
  const users = tests.filter(({ body }) => uses.test(body));
  assert.ok(users.length >= 3, 'the tests that use a clipboard');
  assert.deepEqual(
    users.filter(({ body }) => !body.includes('Clipboard::in_memory()')).map(({ name }) => name),
    [],
  );
});

test('a program that reads the screen runs only when the variable asks for it, and says so', () => {
  const programs = files.filter(({ file, text }) => file.startsWith('tests/') && /fn read_screen\b/.test(text));
  assert.deepEqual(
    programs.map(({ file }) => file),
    ['tests/picture_edges.rs'],
  );
  const main = programs[0]!.text.split('\nfn main')[1]!;
  const [before, after] = main.split('Application::new()');
  assert.match(
    before!,
    /var\("BAKE_CHECK_DESKTOP_TESTS"\)[^{]*!= Ok\("1"\) \{\s*return println!\("SKIPPED picture_edges: /,
  );
  assert.match(after!, /println!\("RAN picture_edges on /);
});

test('the check shows what a program says about itself', () => {
  const log = 'running 1 test\nRAN picture_edges on macos: passed\nSKIPPED other: why\ntest RAN x\n';
  assert.deepEqual(programNotes(log), ['RAN picture_edges on macos: passed', 'SKIPPED other: why']);
});

test('the macOS job asks for the program', () => {
  const workflow = readFileSync(join(repo, '.github/workflows/macos.yml'), 'utf8');
  const job = workflow.split(/^(?= {2}[\w-]+:$)/m).find((text) => text.includes('check --only rust '))!;
  assert.match(job, /^ {4}env:\n(?: {6}.*\n)* {6}BAKE_CHECK_DESKTOP_TESTS: '1'$/m);
});
