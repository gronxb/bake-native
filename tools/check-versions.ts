#!/usr/bin/env node
// The version table (packages/core/compat.json) against every place that states the same
// versions:
//   node tools/check-versions.ts [--tag vX.Y.Z]   (pnpm check, --quick too; the release workflow
//                                                   passes the pushed tag)
// - @bake-native/core's version, the runtime version (runtime-provides.json) and every
//   @bake-native/toolchain-* package move together; @bake-native/core lists each toolchain package as an
//   optional dependency, each package's publishConfig os / cpu match its key (publishConfig, so pnpm
//   install does not warn on other hosts; `pnpm pack` writes them into the tarball) and its "files" are its
//   THIRD_PARTY_NOTICES.txt and the table's
//   tools, apps and libraries (bin/) and Apple runtime (apple/, a macOS on Apple silicon package
//   only), and a macOS or Linux package names its tools as executable files for `pnpm pack`;
//   every tool is hermesc or a Rust tool with a cargo binary, every app a binary of
//   examples/windows
// - hostProtocol = the one in runtime-provides.json
// - hermes.commit = the pin in tools/build-hermes/Plugins/BuildHermes/plugin.swift = the commit the JSI
//   files of bake-native were copied from, unchanged (tools/vendor-jsi.ts)
// - schemaDigest = the generated Rust host ABI (what the Rust tools report in --version); batchDigest = batch-wire.js BATCH_DIGEST = the generated Rust
//   batch reader; octane = the pnpm catalog's octane
// - a release tag names exactly that version
// - the version is 0.x: BakeNative does not release 1.0.0
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repositoryJsiIssues } from './vendor-jsi.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(repo, path), 'utf8');
const json = (path) => JSON.parse(read(path));
const grab = (text, re, what) => {
  const m = text.match(re);
  if (!m) throw new Error(`cannot find ${what}`);
  return m[1];
};

/** What is wrong with a version that leaves 0.x; [] for 0.y.z. */
export const beyondZero = (name: string, version: string): string[] =>
  version.startsWith('0.') ? [] : [`${name} is ${version}: BakeNative stays on 0.x, so use a minor version`];

/** Mismatches between the table and the repository; [] when everything agrees. */
export function versionIssues({ tag }: { tag?: any } = {}) {
  const t = json('packages/core/compat.json');
  const v = t['@bake-native/core'];
  const issues = beyondZero('@bake-native/core', v);
  const expect = (what, actual, wanted) => {
    if (String(actual) !== String(wanted)) issues.push(`${what} is ${actual}; compat.json says ${wanted}`);
  };
  const js = json('packages/core/package.json');
  expect('core package name', js.name, '@bake-native/core');
  expect('core package version', js.version, v);
  const cli = json('packages/cli/package.json');
  expect('cli package name', cli.name, 'bake-native');
  expect('cli package version', cli.version, v);
  expect('bake-native core dependency', cli.dependencies?.[js.name], 'workspace:*');
  const bundlerVite = json('packages/bundler-vite/package.json');
  expect('bundler-vite package name', bundlerVite.name, '@bake-native/bundler-vite');
  expect('bundler-vite package version', bundlerVite.version, v);
  expect('bake-native bundler-vite dependency', cli.dependencies?.[bundlerVite.name], 'workspace:*');
  const compiler = json('packages/compiler/package.json');
  expect('compiler package name', compiler.name, '@bake-native/compiler');
  expect('compiler package version', compiler.version, v);
  expect('compiler core dependency', compiler.dependencies?.[js.name], 'workspace:*');
  expect('bake-native compiler dependency', cli.dependencies?.[compiler.name], 'workspace:*');
  const codegen = json('packages/codegen/package.json');
  expect('codegen package name', codegen.name, '@bake-native/codegen');
  expect('codegen package version', codegen.version, v);
  expect('codegen core dependency', codegen.dependencies?.[js.name], 'workspace:*');
  expect('codegen compiler dependency', codegen.dependencies?.[compiler.name], 'workspace:*');
  expect('bake-native codegen dependency', cli.dependencies?.[codegen.name], 'workspace:*');
  for (const framework of ['react', 'octane']) {
    const adapter = json(`packages/${framework}/package.json`);
    expect(`${framework} adapter name`, adapter.name, `@bake-native/${framework}`);
    expect(`${adapter.name} version`, adapter.version, v);
    expect(`${adapter.name} core dependency`, adapter.dependencies?.[js.name], 'workspace:*');
  }
  const scaffolder = json('packages/create-bake-app/package.json');
  expect('scaffolder package name', scaffolder.name, 'create-bake-app');
  expect('create-bake-app version', scaffolder.version, v);
  expect('compat.json runtime.version', t.runtime.version, v);
  const [major, minor] = v.split('.').map(Number);
  expect('compat.json runtime.series', t.runtime.series, major === 0 ? `0.${minor}` : `${major}`);
  const provides = json('packages/core/src/runtime-provides.json');
  expect('runtime-provides.json runtime', provides.runtime, t.runtime.version);
  expect('runtime-provides.json hostProtocol', provides.hostProtocol, t.hostProtocol);
  expect('runtime-provides.json minHostProtocol', provides.minHostProtocol, t.minHostProtocol);
  expect(
    'the Hermes pin (tools/build-hermes/Plugins/BuildHermes/plugin.swift)',
    grab(read('tools/build-hermes/Plugins/BuildHermes/plugin.swift'), /pinnedSHA = "([0-9a-f]{40})"/, 'pinnedSHA'),
    t.hermes.commit,
  );
  expect(
    'BATCH_DIGEST (packages/core/src/batch-wire.js)',
    grab(read('packages/core/src/batch-wire.js'), /BATCH_DIGEST = '([^']+)'/, 'BATCH_DIGEST'),
    t.batchDigest,
  );
  expect(
    'the pnpm catalog octane (pnpm-workspace.yaml)',
    grab(read('pnpm-workspace.yaml'), /^  octane:\s*\n(?:    [^\n]+\n)*?    octane:\s*([^\s#]+)/m, 'catalog octane'),
    t.octane,
  );

  const optional = cli.optionalDependencies ?? {};
  for (const [key, { package: name, tools, apps = [], apple = [] }] of Object.entries<any>(t.toolchain)) {
    const dir = `packages/toolchain-${key}`;
    let pkg;
    try {
      pkg = json(`${dir}/package.json`);
    } catch {
      issues.push(`${dir}/package.json is missing (${name})`);
      continue;
    }
    const [os, cpu] = key.split('-');
    expect(`${key} toolchain package`, name, `@bake-native/toolchain-${key}`);
    expect(`${dir} name`, pkg.name, name);
    expect(`${name} version`, pkg.version, v);
    expect(`${name} publishConfig.os`, JSON.stringify(pkg.publishConfig?.os), JSON.stringify([os]));
    expect(`${name} publishConfig.cpu`, JSON.stringify(pkg.publishConfig?.cpu), JSON.stringify([cpu]));
    for (const field of ['os', 'cpu', 'libc'])
      if (pkg[field] !== undefined)
        issues.push(
          `${name} declares ${field} at the top level: move it to publishConfig (pnpm install warns on other hosts)`,
        );
    expect(
      `${name} files`,
      JSON.stringify(pkg.files),
      JSON.stringify(['THIRD_PARTY_NOTICES.txt', 'bin', ...(apple.length ? ['apple'] : [])]),
    );
    // The prebuilt Apple runtime (BakeNative.xcframework: arm64 slices, built with Xcode): its
    // archive and runtime.json, on the host that builds iOS and macOS apps with it.
    if (apple.length) {
      expect(`${name} apple`, JSON.stringify(apple), JSON.stringify(['BakeNative.xcframework.zip', 'runtime.json']));
      if (key !== 'darwin-arm64')
        issues.push(`${name} lists an Apple runtime, which only darwin-arm64 builds and uses`);
    }
    // `pnpm pack` writes every file that is not a "bin" entry as 0644: the tools and apps of a
    // macOS or Linux package are named here, or they install without the executable bit and cannot run.
    if (os !== 'win32')
      expect(
        `${name} publishConfig.executableFiles`,
        JSON.stringify(pkg.publishConfig?.executableFiles),
        JSON.stringify([...tools, ...apps].map((tool) => `./bin/${tool}`)),
      );
    if (!tools.includes('hermesc')) issues.push(`${name} has no hermesc`);
    for (const tool of tools.filter((tool) => tool !== 'hermesc')) {
      const cratePath = `native/rust/crates/${tool}/Cargo.toml`;
      if (!existsSync(join(repo, cratePath))) continue;
      if (!read(cratePath).includes(`name = "${tool}"`))
        issues.push(`${name} lists ${tool}, which is not a cargo binary in native/rust/crates`);
    }
    for (const app of apps)
      if (!read('native/rust/crates/bake-host-gpui/Cargo.toml').includes(`name = "${app}"`))
        issues.push(`${name} lists the app ${app}, which is not a binary of bake-host-gpui`);
    expect(`bake-native optionalDependencies[${name}]`, optional[name], 'workspace:*');
  }
  for (const name of Object.keys(optional))
    if (!Object.values<any>(t.toolchain).some((entry) => entry.package === name))
      issues.push(`bake-native optionalDependencies has ${name}, which compat.json does not list`);
  if (Object.keys(js.optionalDependencies ?? {}).length)
    issues.push('@bake-native/core must not declare optionalDependencies (toolchains belong to bake-native)');

  issues.push(...repositoryJsiIssues(repo));

  if (tag !== undefined) expect(`the release tag ${tag}`, tag.replace(/^v/, ''), v);
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--tag');
  const tag = i > 0 ? process.argv[i + 1] : undefined;
  const issues = versionIssues({ tag });
  for (const issue of issues) console.error(`✗ ${issue}`);
  if (issues.length) {
    console.error(`\n${issues.length} version mismatch(es); change versions with tools/release/version.ts.`);
    process.exit(1);
  }
  const t = json('packages/core/compat.json');
  console.log(
    `version table ok: @bake-native/core ${t['@bake-native/core']}, runtime ${t.runtime.version} (series ${t.runtime.series}), ` +
      `host protocol ${t.hostProtocol}, Hermes ${t.hermes.commit.slice(0, 12)} (HBC v${t.hermes.bytecode}), ` +
      `schema ${t.schemaDigest}, batch ${t.batchDigest}, octane ${t.octane}, toolchain packages ${Object.keys(t.toolchain).join(', ')}`,
  );
}
