#!/usr/bin/env node
// node tools/ci-hermes-inputs.ts apple|windows|android
//
// The files of this repository that a Hermes build depends on, and their hash for the key of a cached build.
// This is the only list: macos.yml (through ci-parity-plan.ts), e2e.yml and hermes-prebuild.ts get their keys from here.
// Hermes' own source is not in it, the pinned commit stands in each key. Only files that Git tracks count, so
// that a build does not change the key that its result is saved under.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, runGit } from './ci-github.ts';

const EVERY = ['tools/build-hermes/Plugins/', 'tools/build-hermes/intl/'];

/** Files, and folders with "/" at the end. No workflow caches the Android build today. */
export const HERMES_INPUTS = {
  apple: [...EVERY, 'tools/build-hermes/Package.swift'],
  windows: [...EVERY, 'tools/build-hermes/windows.ps1', 'tools/build-hermes/windows/', 'native/hermes/'],
  android: [
    ...EVERY,
    'tools/build-hermes/android.sh',
    'tools/build-hermes/android/',
    'tools/android-abis.ts',
    'native/hermes/',
  ],
};
export type HermesTarget = keyof typeof HERMES_INPUTS;

/** The SHA-256 of the names and bytes of the inputs of `target`. */
export function hermesInputsHash(
  target: HermesTarget,
  read: (path: string) => Buffer = (path) => readFileSync(join(repoRoot, path)),
): string {
  const inputs = HERMES_INPUTS[target];
  const files = runGit(['ls-files', '-z', '--', ...inputs])
    .split('\0')
    .filter(Boolean)
    .sort();
  const missing = inputs.filter((input) => !files.some((file) => file.startsWith(input)));
  if (missing.length > 0)
    throw new Error(`no file at ${missing.join(', ')}: was it moved? (tools/ci-hermes-inputs.ts)`);
  const hash = createHash('sha256');
  for (const file of files) hash.update(`${file}\0${createHash('sha256').update(read(file)).digest('hex')}\n`);
  return hash.digest('hex');
}

if (import.meta.main) {
  const target = process.argv[2] ?? '';
  if (!Object.hasOwn(HERMES_INPUTS, target)) {
    console.error(`usage: ci-hermes-inputs.ts ${Object.keys(HERMES_INPUTS).join('|')}`);
    process.exit(2);
  }
  console.log(hermesInputsHash(target as HermesTarget));
}
