import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { inputState, mtimeMs, packageDistFiles, readStamp, writeStamp } from './inputs.ts';

const dir = mkdtempSync(join(tmpdir(), 'prepare-inputs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('inputState', () => {
  const times: Record<string, number> = { 'a/x.ts': 100, 'b/y.ts': 300, 'c/z.ts': 200 };
  const time = (file: string) => times[file] ?? null;

  it('names the newest file and its time', () => {
    expect(inputState(Object.keys(times), time)).toMatchObject({ newestMs: 300, newestPath: 'b/y.ts' });
  });

  it('has one digest for one set of paths, whatever their order, repeats or times', () => {
    const digest = inputState(['a/x.ts', 'b/y.ts'], time).digest;
    expect(inputState(['b/y.ts', 'a/x.ts', 'a/x.ts'], time).digest).toBe(digest);
    expect(inputState(['a/x.ts', 'b/y.ts'], () => 5).digest).toBe(digest);
  });

  it('changes its digest when a file is added, renamed or gone from the disk', () => {
    const digest = inputState(['a/x.ts', 'b/y.ts'], time).digest;
    expect(inputState(['a/x.ts', 'b/y.ts', 'c/z.ts'], time).digest).not.toBe(digest);
    expect(inputState(['a/x.ts', 'c/z.ts'], time).digest).not.toBe(digest);
    // git still lists a deleted tracked file: it is not on the disk, so it is not in the digest.
    expect(inputState(['a/x.ts', 'b/y.ts', 'deleted.ts'], time).digest).toBe(digest);
    expect(inputState(['a/x.ts', 'b/y.ts'], (file) => (file === 'b/y.ts' ? null : 1)).digest).not.toBe(digest);
  });
});

describe('the disk', () => {
  it('reads a file time, or null for a file that is not there', () => {
    const file = join(dir, 'file.txt');
    writeFileSync(file, 'x');
    utimesSync(file, 1_700_000_000, 1_700_000_000);
    expect(mtimeMs(file)).toBe(1_700_000_000_000);
    expect(mtimeMs(join(dir, 'missing.txt'))).toBeNull();
  });

  it('lists the built files of every package, with repository paths', () => {
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, 'packages/cli/dist/chunks'), { recursive: true });
    mkdirSync(join(repo, 'packages/core/src'), { recursive: true });
    mkdirSync(join(repo, 'packages/react/dist'), { recursive: true });
    writeFileSync(join(repo, 'packages/cli/dist/bake.js'), '');
    writeFileSync(join(repo, 'packages/cli/dist/chunks/a.js'), '');
    writeFileSync(join(repo, 'packages/core/src/index.ts'), '');
    writeFileSync(join(repo, 'packages/react/dist/index.js'), '');
    expect(packageDistFiles(repo).sort()).toEqual([
      'packages/cli/dist/bake.js',
      'packages/cli/dist/chunks/a.js',
      'packages/react/dist/index.js',
    ]);
    expect(packageDistFiles(join(dir, 'no-such-repo'))).toEqual([]);
  });

  it('writes a stamp where it is asked to and reads it back', () => {
    const file = join(dir, 'stamps/web/examples__app.json');
    const stamp = { command: 'c', inputs: 'd', startedAt: 1, finishedAt: 2 };
    writeStamp(file, stamp);
    expect(readStamp(file)).toEqual(stamp);
  });

  it('has no stamp for a missing, broken or incomplete file', () => {
    expect(readStamp(join(dir, 'none.json'))).toBeNull();
    writeFileSync(join(dir, 'broken.json'), '{');
    expect(readStamp(join(dir, 'broken.json'))).toBeNull();
    writeFileSync(join(dir, 'partial.json'), '{"command":"c","inputs":"d","startedAt":1}');
    expect(readStamp(join(dir, 'partial.json'))).toBeNull();
  });
});
