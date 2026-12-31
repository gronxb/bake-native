import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { FIRST_FRAME_MAC, noInspect, PARITY5_MAC, withoutHosts } from './missing-host.ts';

test('a run that asks for a platform without a host stops with the reason and the issue', () => {
  expect(() => withoutHosts([PARITY5_MAC, noInspect('ios')], { selected: ['web', 'macos'] })).toThrow(
    /^macos is not covered: its test host Parity5Mac was removed \(#669\)$/,
  );
});

test('a run of all targets says what it leaves out, another target runs without a note', () => {
  const notes: string[] = [];
  const note = (line: string) => void notes.push(line);
  withoutHosts([FIRST_FRAME_MAC], { selected: ['ios'], note });
  expect(notes).toEqual([]);
  withoutHosts([FIRST_FRAME_MAC], { selected: [], note });
  if (typeof process.send !== 'function') expect(notes).toEqual([expect.stringContaining('macos is not covered')]);
});

test('no pipeline config or build script starts a host that is not in the repository', () => {
  const e2e = join(import.meta.dirname, '..');
  const files = [
    ...readdirSync(e2e).filter((name) => /^pipeline\..*\.config\.ts$/.test(name)),
    ...['clock', 'first-frame', 'first-screen', 'inspect', 'locales'].map((dir) => `${dir}/build.ts`),
  ];
  expect(files.length).toBeGreaterThan(15);
  const gone = /parity5\/mac'|mac-build|FirstFrameMac|examples\/windows/;
  expect(files.filter((name) => gone.test(readFileSync(join(e2e, name), 'utf8')))).toEqual([]);
});
