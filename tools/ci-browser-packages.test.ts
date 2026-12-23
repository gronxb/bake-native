// The limited download of the browser packages (`tools/ci-browser-packages.ts`).
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { installBrowserPackages, missingPackages, TRIES, withoutAzureMirror } from './ci-browser-packages.ts';

const MIRRORS = 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\n';
const MISSING = 'Missing system dependencies (2):\n  libgtk-4-1\n  libwoff1\n';

/** Runs the install on a fake runner; `fails` says which command fails (null status: killed). */
function install(fails: (line: string, count: number) => boolean, dryRun = MISSING) {
  const lines: string[] = [];
  let mirrors = MIRRORS;
  let error: Error | null = null;
  try {
    installBrowserPackages(
      { workspace: '@bake-native/parity-tests', browsers: ['webkit', 'chromium'], packageDir: '/cache' },
      {
        run(command, args, { input } = {}) {
          const line = [command, ...args].join(' ');
          lines.push(line);
          if (line.startsWith('sudo tee ')) mirrors = input!;
          return {
            status: fails(line, lines.filter((l) => l === line).length) ? 124 : 0,
            stdout: command === 'pnpm' ? dryRun : '',
          };
        },
        readMirrors: () => mirrors,
        log() {},
      },
    );
  } catch (e) {
    error = e as Error;
  }
  const count = (part: string) => lines.filter((line) => line.includes(part)).length;
  return { lines, error, mirrors, downloads: count('--download-only'), installs: count('--no-download') };
}

test('downloads under a time limit, then installs once without downloading', () => {
  const { lines, error, mirrors, downloads, installs } = install(() => false);
  assert.equal(error, null);
  assert.deepEqual([downloads, installs, mirrors], [1, 1, MIRRORS]);
  for (const line of lines.filter((l) => / update$|--download-only/.test(l))) {
    assert.match(line, /^sudo timeout --kill-after=10 \d+ apt-get /);
  }
  assert.ok(
    lines.findIndex((l) => l.includes('--download-only')) < lines.findIndex((l) => l.includes('--no-download')),
  );
  assert.match(
    lines.find((l) => l.includes('--no-download'))!,
    /^sudo apt-get install .* libgtk-4-1 libwoff1$/,
  );
});

test('tries a download again, then without the slow mirror', () => {
  for (const part of ['--download-only', ' update']) {
    const { error, mirrors, installs } = install((line, count) => line.includes(part) && count === 1);
    assert.equal(error, null, part);
    assert.equal(mirrors, 'https://archive.ubuntu.com/ubuntu/\tpriority:2\n', part);
    assert.equal(installs, 1, part);
  }
});

test('fails after the last try and installs nothing', () => {
  const { error, downloads, installs } = install((line) => line.includes('--download-only'));
  assert.match(error!.message, /did not download in 3 tries/);
  assert.deepEqual([downloads, installs], [TRIES, 0]);
});

test('never tries the install itself again', () => {
  const { error, downloads, installs } = install((line) => line.includes('--no-download'));
  assert.match(error!.message, /could not install/);
  assert.deepEqual([downloads, installs], [1, 1]);
});

test('downloads and installs nothing when every package is there', () => {
  const { error, downloads, installs } = install(() => false, 'All system dependencies are installed.\n');
  assert.deepEqual([error, downloads, installs], [null, 0, 0]);
});

test('reads the whole package list or fails', () => {
  assert.deepEqual(missingPackages(MISSING), ['libgtk-4-1', 'libwoff1']);
  for (const output of ['', 'Error: apt-get exited with code 100', MISSING.replace('(2)', '(3)')]) {
    assert.throws(() => missingPackages(output), /cannot read the package list/);
  }
});

test('keeps the mirror list when Azure is not in it or is the only one', () => {
  assert.equal(withoutAzureMirror(''), null);
  assert.equal(withoutAzureMirror('https://archive.ubuntu.com/ubuntu/\n'), null);
  assert.equal(withoutAzureMirror('http://azure.archive.ubuntu.com/ubuntu/\n'), null);
});
