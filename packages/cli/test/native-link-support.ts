// Paths and helpers of the native-link tests.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';

export const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const apps = join(repo, 'tests/native-modules/apps');

export function tmp(t, name = 'bake-native-link-') {
  const dir = mkdtempSync(join(tmpdir(), name));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const byPath = (files) => Object.fromEntries(files.map((f) => [f.path, f.text]));
