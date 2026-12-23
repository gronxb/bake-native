import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { publicConflicts, publicFolderFindings } from './web-public-folder.ts';

function app(...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-public-folder-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '');
  }
  return root;
}

test('a public file conflicts with the output of the same address, in upper or lower case', () => {
  const outputs = ['index.html', 'assets/a-1.png'];
  assert.deepEqual(publicConflicts(['robots.txt', 'assets/b.png', 'shop/index.html'], outputs), []);
  assert.deepEqual(publicConflicts(['Index.html', 'assets/a-1.png'], outputs), [
    ['Index.html', 'index.html'],
    ['assets/a-1.png', 'assets/a-1.png'],
  ]);
});

test('an output folder conflicts with a file of its name, not with files in it', () => {
  assert.deepEqual(publicConflicts(['assets/b.png'], ['assets/']), []);
  assert.deepEqual(publicConflicts(['assets'], ['assets/']), [['assets', 'assets/']]);
});

test('a finding names the public file and the output file', () => {
  const root = app('public/index.html', 'public/robots.txt');
  const [finding, ...rest] = publicFolderFindings({ root, out: join(root, 'dist') });
  assert.deepEqual(rest, []);
  assert.equal(finding!.file, 'public/index.html');
  assert.match(finding!.message, /`public\/index\.html` has the address of `dist\/web\/index\.html`/);
});

test('nothing is reported without a public folder, or when the app does not copy it', () => {
  assert.deepEqual(publicFolderFindings({ root: app() }), []);
  const root = app('public/index.html');
  assert.deepEqual(publicFolderFindings({ root, vite: { publicDir: false } }), []);
  assert.deepEqual(publicFolderFindings({ root, vite: { build: { copyPublicDir: false } } }), []);
});

test("the app's own folder is the one that is looked at", () => {
  const root = app('public/index.html', 'static/THIRD_PARTY_NOTICES.txt');
  const found = publicFolderFindings({ root, vite: { publicDir: 'static' } });
  assert.deepEqual(
    found.map((f) => f.file),
    ['static/THIRD_PARTY_NOTICES.txt'],
  );
});
