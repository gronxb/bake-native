#!/usr/bin/env node
// Sets the release version everywhere the version table says it must be equal:
//   node tools/release/version.ts [x.y.z[-pre]]
// Without a version it takes @bake-native/core's package.json version: `pnpm version-packages` runs it
// right after `changeset version` has bumped @bake-native/core and the toolchain packages (fixed group).
// packages/core/package.json, compat.json ("@bake-native/core", runtime.version, runtime.series),
// both adapters' package.json files, every packages/toolchain-*/package.json, and
// packages/core/src/runtime-provides.json. Then
// tools/check-versions.ts must pass.
// (hostProtocol, the Hermes pin, the schema digests and octane change with the code that changes
// them, not here. The Rust tools take the version from compat.json when they are compiled.)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beyondZero, versionIssues } from '../check-versions.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const version = process.argv[2] ?? JSON.parse(readFileSync(join(repo, 'packages/core/package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
  console.error('usage: version.ts [x.y.z[-pre]]');
  process.exit(2);
}
for (const issue of beyondZero('the release', version)) {
  console.error(`✗ ${issue}`);
  process.exit(1);
}
const [major, minor] = version.split('.').map(Number);

const editJSON = (path, edit) => {
  const file = join(repo, path);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  edit(data);
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
};
editJSON('packages/core/package.json', (p) => (p.version = version));
editJSON('packages/core/compat.json', (c) => {
  c['@bake-native/core'] = version;
  c.runtime.version = version;
  c.runtime.series = major === 0 ? `0.${minor}` : `${major}`;
});
const toolchains = readdirSync(join(repo, 'packages')).filter((d) => d.startsWith('toolchain-'));
for (const dir of ['cli', 'bundler-vite', 'compiler', 'codegen', 'react', 'octane', 'create-bake-app', ...toolchains])
  editJSON(`packages/${dir}/package.json`, (p) => (p.version = version));
editJSON('packages/core/src/runtime-provides.json', (p) => (p.runtime = version));

const issues = versionIssues();
for (const issue of issues) console.error(`✗ ${issue}`);
if (issues.length) process.exit(1);
console.log(
  `version ${version}: @bake-native/core, both adapters, create-bake-app, compat.json, toolchain packages, runtime-provides.json`,
);
