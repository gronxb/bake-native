import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { writeOutputNotices } from '../../packages/cli/src/notices.ts';
import { repo } from './licenses.ts';
import { publicProblems } from './studio-notices.ts';

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'studio-notices-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = (name: string, text = name) => {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
};
const notices = (dir: string, title = 'x', text = 'MIT text') =>
  writeOutputNotices(join(root, dir), {
    title,
    generator: 'test',
    components: [
      {
        name: 'a',
        version: '1.0.0',
        license: 'MIT',
        url: 'https://a',
        where: ['x'],
        texts: [{ title: 'LICENSE', text }],
      },
    ],
  });

test('a compiled or bundled file needs notices in its folder or above it', () => {
  file('studio/core.wasm');
  file('demo/assets/index.js');
  file('fonts/inter.woff2');
  file('images/a.png');
  expect(publicProblems(root).sort()).toEqual([
    'demo/assets/index.js has no THIRD_PARTY_NOTICES.txt in its folder or above it',
    'fonts/inter.woff2 has no THIRD_PARTY_NOTICES.txt in its folder or above it',
    'studio/core.wasm has no THIRD_PARTY_NOTICES.txt in its folder or above it',
  ]);
  notices('demo');
  expect(publicProblems(root).some((p) => p.startsWith('demo/'))).toBe(false);
});

test('notices without a license text do not count', () => {
  file('demo/index.js');
  notices('demo', 'x', ' ');
  expect(publicProblems(root)).toEqual(['demo: a 1.0.0: no license text']);
});

test('the notices belong to one wasm file, not to another build of it', () => {
  file('studio/core.wasm', 'build 1');
  notices('studio', `core.wasm (SHA-256 ${createHash('sha256').update('build 1').digest('hex')})`);
  expect(publicProblems(root)).toEqual([]);
  file('studio/core.wasm', 'build 2');
  expect(publicProblems(root)).toEqual([
    expect.stringMatching(/^studio\/core\.wasm is not the file its notices were made for/),
  ]);
});

test('a wasm file with a home folder path of its builder is refused, whatever the system', () => {
  notices('.');
  const homeProblems = (text: string) => {
    file('core.wasm', `\0asm\0${text}\0`);
    return publicProblems(root).filter((p) => p.includes('home folder'));
  };
  for (const path of [
    '/Users/someone/.cargo/a.rs',
    '/home/someone/a.rs',
    '/root/a.rs',
    'C:\\Users\\someone\\a.rs',
    'C:/Users/someone/a.rs',
  ])
    expect(homeProblems(path), path).toEqual(['core.wasm contains a home folder path of the machine that built it']);
  for (const path of ['~/.cargo/registry/a.rs', '~\\.cargo\\a.rs', '/rustc/0123/library/core/src/a.rs'])
    expect(homeProblems(path), path).toEqual([]);
});

test('docs/public/studio has the notices of the bake-core.wasm that is in it', () => {
  expect(publicProblems(join(repo, 'docs/public/studio'))).toEqual([]);
});
