// A number in a style object is a CSS number for the properties that take one, on every target and in both renderers.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const TARGETS = ['web', 'ios', 'android', 'mac', 'windows'];
const APPS = {
  tsx: (style: string) =>
    `export default function App() { return <view style={${style}}><text>Numbers</text></view>; }`,
  tsrx: (style: string) => `export function App() @{ <view style={${style}}><text>Numbers</text></view> }`,
};

function check(extension: keyof typeof APPS, style: string): [string, any[]][] {
  const root = mkdtempSync(join(tmpdir(), 'bake-numbers-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, `src/App.${extension}`), APPS[extension](style));
  const args = [join(repo, 'packages/cli/dist/bake.js'), 'check', '--root', root, '-t', TARGETS.join(), '--json'];
  const { stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.ok(stdout.trim().startsWith('{'), stderr + stdout);
  const { targets } = JSON.parse(stdout);
  return TARGETS.map((target) => [target, (targets[target].errors ?? []).map((e: any) => [e.id, e.message])]);
}

/** React's style objects take no `scale`, `tabSize` or grid lines (`react-style`). */
const NUMBERS = {
  tsx: '{ aspectRatio: 2, width: 40 }',
  tsrx: '{ aspectRatio: 2, scale: 1.5, tabSize: 4, gridRow: 2, gridColumnStart: 1, width: 40 }',
};

for (const extension of ['tsx', 'tsrx'] as const) {
  test(`App.${extension}: ${NUMBERS[extension]} is accepted`, () => {
    assert.deepEqual(
      check(extension, NUMBERS[extension]),
      TARGETS.map((target) => [target, []]),
    );
  }, 120_000);

  test(`App.${extension}: a negative aspectRatio is refused as it is written`, () => {
    for (const [target, errors] of check(extension, '{ aspectRatio: -1 }').slice(1))
      assert.match(
        errors.map(([, message]: string[]) => message).join('\n'),
        /`aspect-ratio: -1` is not supported/,
        target,
      );
  }, 120_000);
}
