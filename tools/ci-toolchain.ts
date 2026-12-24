#!/usr/bin/env node
// Prints the npm package of the prebuilt toolchain that a CI job installs for its checkout:
//   npm install "$(node tools/ci-toolchain.ts)"
//
// It is the version of the checkout, so a branch from before a release keeps the hermesc it was written for.
// The version pull request raises the version before npm has it, and takes `latest`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './ci-github.ts';

/** `published`: the answer of `npm view <name> versions --json`, one text when there is only one version. */
export function toolchainPackage(checkout: { name: string; version: string }, published: string): string {
  const versions = [JSON.parse(published)].flat();
  return `${checkout.name}@${versions.includes(checkout.version) ? checkout.version : 'latest'}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkout = JSON.parse(readFileSync(join(repoRoot, 'packages/toolchain-linux-x64/package.json'), 'utf8'));
  const { status, stdout, error } = spawnSync('npm', ['view', checkout.name, 'versions', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`npm did not list the versions of ${checkout.name}`);
  console.log(toolchainPackage(checkout, stdout));
}
