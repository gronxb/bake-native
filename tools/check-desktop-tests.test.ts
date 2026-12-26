// A Rust test of the desktop host must leave the clipboard and the screen of the person at this computer alone.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'vitest';

const repo = resolve(import.meta.dirname, '..');
const crate = join(repo, 'native/rust/crates/bake-host-gpui');
const files = ['src', 'tests'].flatMap((folder) =>
  readdirSync(join(crate, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.rs'))
    .map((file) => ({ file: `${folder}/${file}`, text: readFileSync(join(crate, folder, file), 'utf8') })),
);
/** The body of every `#[test]`, without the code around it. */
const tests = files.flatMap(({ text }) =>
  text
    .split(/^(?=[ \t]*#\[test\])/m)
    .slice(1)
    .map((body) => {
      const indent = /^[ \t]*/.exec(body)![0];
      return { name: /fn (\w+)/.exec(body)![1]!, body: body.split(new RegExp(`^${indent}}`, 'm'))[0]! };
    }),
);

test('a test that copies or pastes has a clipboard in memory', () => {
  // The keys count with Ctrl or Cmd: (key, shift, ctrl, alt, meta).
  const uses = /"Clipboard"|Clipboard::|key_down_(?:with_modifiers|outcome)\("[cxv]", \w+, (?!false, false, false)/;
  const users = tests.filter(({ body }) => uses.test(body));
  assert.ok(users.length >= 4, 'the tests that use a clipboard');
  const own = /Clipboard::in_memory\(\)|BAKE_CHECK_DESKTOP_TESTS/;
  assert.deepEqual(
    users.filter(({ body }) => !own.test(body)).map(({ name }) => name),
    [],
  );
});

test('a program that reads the screen runs only when the variable asks for it', () => {
  const programs = files.filter(({ file, text }) => file.startsWith('tests/') && /fn read_screen\b/.test(text));
  assert.deepEqual(
    programs.map(({ file }) => file),
    ['tests/picture_edges.rs'],
  );
  for (const { text } of programs) {
    const main = text.slice(text.indexOf('\nfn main'));
    assert.ok(main.indexOf('BAKE_CHECK_DESKTOP_TESTS') > 0);
    assert.ok(main.indexOf('BAKE_CHECK_DESKTOP_TESTS') < main.indexOf('Application::new()'));
  }
});

test('CI asks for both', () => {
  const workflow = readFileSync(join(repo, '.github/workflows/macos.yml'), 'utf8');
  const job = workflow.split(/^(?= {2}[\w-]+:$)/m).find((text) => text.includes('check --only rust '))!;
  assert.match(job, /^ {4}env:\n(?: {6}.*\n)* {6}BAKE_CHECK_DESKTOP_TESTS: '1'$/m);
});

// With --plan, which also runs nothing, in case --help is lost.
test('--help says how the check is used and runs nothing', () => {
  const out = execFileSync(process.execPath, [join(repo, 'tools/check.ts'), '--help', '--plan'], { encoding: 'utf8' });
  assert.match(out, /node tools\/check\.ts \[--quick\]/);
  assert.doesNotMatch(out, /▸|import /);
});
