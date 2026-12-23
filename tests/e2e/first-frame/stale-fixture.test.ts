import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { framePlan } from '../../../packages/cli/src/build-frames.ts';
import { assembleStale } from './stale-fixture.ts';

// The name comes from the build, so that a new name there cannot leave the fixture behind again.
const [snapshot] = framePlan({ preview: {} } as Parameters<typeof framePlan>[0], []).frameFiles;
let bundles: string;

function bundle(name: string, build: string, frame: object | null = { file: snapshot }) {
  const files = {
    'app.hbc': `${build} shell`,
    'app.css': `${build} css`,
    'manifest.json': JSON.stringify({ build, frame }),
    [`chunks/app-main-${build}.hbc`]: `${build} code`,
    ...(frame ? { [snapshot]: `${build} snapshot` } : {}),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(bundles, name, file)), { recursive: true });
    writeFileSync(join(bundles, name, file), text);
  }
}
const read = (name: string, file: string) => readFileSync(join(bundles, name, file), 'utf8');

beforeEach(() => {
  bundles = mkdtempSync(join(tmpdir(), 'stale-fixture-'));
  bundle('app', 'a');
  bundle('stale', 'b');
  bundle('stale-hbc', 'the catalog row');
  return () => rmSync(bundles, { recursive: true, force: true });
});

test('stale is build B with the snapshot of build A', () => {
  assembleStale(bundles);
  expect(read('stale', snapshot)).toBe('a snapshot');
  expect(read('stale', 'app.hbc')).toBe('b shell');
  expect(read('stale', 'app.css')).toBe('b css');
  expect(JSON.parse(read('stale', 'manifest.json')).build).toBe('b');
  expect(readdirSync(join(bundles, 'stale/chunks'))).toEqual(['app-main-b.hbc']);
});

test('stale-hbc is build A with the code of build B, and B finds its chunks', () => {
  assembleStale(bundles);
  expect(read('stale-hbc', 'app.hbc')).toBe('b shell');
  expect(read('stale-hbc', 'chunks/app-main-b.hbc')).toBe('b code');
  expect(read('stale-hbc', snapshot)).toBe('a snapshot');
  expect(read('stale-hbc', 'app.css')).toBe('a css');
  expect(JSON.parse(read('stale-hbc', 'manifest.json')).build).toBe('a');
});

test('a bundle without a snapshot stops the build', () => {
  bundle('app', 'a', null);
  expect(() => assembleStale(bundles)).toThrow('names no first-screen snapshot');
});
