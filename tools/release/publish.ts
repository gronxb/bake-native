#!/usr/bin/env node
// Packs and publishes the npm packages of a release (the release workflow's last step):
//   node tools/release/publish.ts --dry-run [--only <name,...>] [--out <dir>]
//   node tools/release/publish.ts --publish [--provenance] [--out <dir>]
//   node tools/release/publish.ts --stage [--provenance] [--out <dir>]
// --independent <name> releases one package on its own version. --screens selects screens.
// The default release publishes the runtime packages, with the
// @bake-native/toolchain-* packages first so @bake-native/core's optional dependencies exist when it lands.
// Each is packed with `pnpm pack` (which rewrites workspace: and catalog: ranges to versions) and
// the tarball is checked: no workspace: / catalog: left, a LICENSE and THIRD_PARTY_NOTICES.txt (the
// other packages' notices are written here first, tools/release/third-party.ts), every toolchain package
// staged and verified (tools/release/stage-toolchain.ts) with exactly the table's bin/ and
// apple/ files in its tarball and, for macOS and Linux, each tool executable in it, @bake-native/core's dist built, the version table
// consistent (tools/check-versions.ts). Then --publish runs `npm publish <tarball>` (in CI it
// authenticates with the workflow's OIDC token through npm trusted publishing, no token secret);
// --stage runs `npm stage publish <tarball>` for manual approval; --dry-run runs `npm publish --dry-run`
// (packs, uploads nothing). A version already on the registry is skipped, so re-running a release is safe.
// A nightly prerelease (`x.y.z-nightly-YYYYMMDD.N`) goes to the `nightly` dist-tag, any other
// prerelease (`x.y.z-rc.1`) goes to `next`, and stable goes to `latest` (override with `--tag`).
// Writes <out>/summary.json.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { workspaceDirs } from '../check-deps.ts';
import { beyondZero, versionIssues } from '../check-versions.ts';
import { resolveDistTag } from './nightly-version.ts';
import { appleFiles, expectedFiles, verify as verifyToolchain } from './stage-toolchain.ts';
import { inventory, NOTICES, render } from './third-party.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    publish: { type: 'boolean', default: false },
    stage: { type: 'boolean', default: false },
    screens: { type: 'boolean', default: false },
    independent: { type: 'string' },
    provenance: { type: 'boolean', default: false },
    tag: { type: 'string' },
    only: { type: 'string' },
    out: { type: 'string', default: join(repo, 'out/release') },
  },
});
const dryRun = values['dry-run'];
const modeCount = Number(dryRun) + Number(values.publish) + Number(values.stage);
if (modeCount !== 1) {
  console.error('pass exactly one of --dry-run, --publish, and --stage');
  process.exit(2);
}
const win = process.platform === 'win32';
const pnpm = (args, opts) =>
  execFileSync(win ? 'corepack.cmd' : 'corepack', ['pnpm', ...args], { encoding: 'utf8', shell: win, ...opts });
const npm = (args, opts) => spawnSync(win ? 'npm.cmd' : 'npm', args, { encoding: 'utf8', shell: win, ...opts });

/** The entries of a .tgz: [{ path, size, mode }], the text of package/package.json and of every package.json in it. */
export function readTarball(file) {
  const tar = gunzipSync(readFileSync(file));
  const entries = [];
  const manifests = {};
  let manifest = null;
  for (let off = 0; off + 512 <= tar.length;) {
    const header = tar.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start, len) => header.toString('utf8', start, start + len).replace(/\0.*$/s, '');
    const name = (field(345, 155) ? field(345, 155) + '/' : '') + field(0, 100);
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    if (type === '0' || type === '') {
      entries.push({ path: name, size, mode: parseInt(field(100, 8).trim() || '0', 8) });
      if (/(^|\/)package\.json$/.test(name)) manifests[name] = tar.toString('utf8', off + 512, off + 512 + size);
      if (name === 'package/package.json') manifest = manifests[name];
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return { entries, manifest, manifests };
}

/** The repository npm provenance names (the trusted publisher on npmjs.com): each package's repository.url. */
export const REPOSITORY = 'git+https://github.com/gronxb/bake-native.git';

// 1. The version table is consistent, the packages to release.
const independent = [
  'screens',
  'router-core',
  'react-router',
  'octane-router',
  'debugger-frontend',
  'plugin-rozenite',
  'testing-react',
  'testing-octane',
].map((name) => `@bake-native/${name}`);
if (values.screens && values.independent !== undefined) throw new Error('Select one independent package');
const choice = values.screens ? 'screens' : values.independent;
const selected = choice === undefined ? null : `@bake-native/${choice}`;
if (selected && !independent.includes(selected)) throw new Error(`Unknown independent package ${selected}`);
const issues = selected ? [] : versionIssues();
if (issues.length) {
  for (const issue of issues) console.error(`✗ ${issue}`);
  process.exit(1);
}
const compat = JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8'));
const keyOf = Object.fromEntries(Object.entries<any>(compat.toolchain).map(([key, { package: name }]) => [name, key]));
let packages = workspaceDirs()
  .filter((dir) => dirname(dir) === join(repo, 'packages'))
  .map((dir) => ({ dir, pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) }))
  .filter(({ pkg }) => pkg.private !== true && (selected ? pkg.name === selected : !independent.includes(pkg.name)))
  .sort((a, b) => Number(!keyOf[a.pkg.name]) - Number(!keyOf[b.pkg.name]) || a.pkg.name.localeCompare(b.pkg.name));
if (values.only) {
  // A release publishes every package or none (@bake-native/core pins each toolchain package's version):
  // --only is for a local dry run on a machine that has one host's toolchain.
  if (!dryRun) {
    console.error('--only is for --dry-run; a release publishes every package');
    process.exit(2);
  }
  const only = values.only.split(',');
  for (const name of only)
    if (!packages.some(({ pkg }) => pkg.name === name)) throw new Error(`--only: no publishable package ${name}`);
  packages = packages.filter(({ pkg }) => only.includes(pkg.name));
}
const version = selected ? packages[0].pkg.version : compat['@bake-native/core'];
const distTag = resolveDistTag(version, values.tag);

// 2. Preconditions per package.
const problems = [];
for (const { dir, pkg } of packages) {
  problems.push(...beyondZero(pkg.name, pkg.version));
  if (keyOf[pkg.name]) problems.push(...verifyToolchain(keyOf[pkg.name]));
  if (!existsSync(join(dir, 'LICENSE'))) problems.push(`${pkg.name}: no LICENSE file`);
  // The third-party notices (a toolchain package's were written when it was staged and checked above).
  if (!keyOf[pkg.name]) {
    const inv = inventory(pkg.name);
    problems.push(...inv.problems);
    if (!inv.problems.length) writeFileSync(join(dir, NOTICES), render(inv));
  }
  if (pkg.name === '@bake-native/bundler-vite') {
    for (const f of ['dist/index.js', 'dist/index.d.ts'])
      if (!existsSync(join(dir, f)))
        problems.push(`@bake-native/bundler-vite: ${f} missing (pnpm --filter @bake-native/bundler-vite build)`);
  }
  if (pkg.name === '@bake-native/compiler') {
    for (const f of ['dist/index.js', 'dist/index.d.ts', 'dist/formatjs-web.json'])
      if (!existsSync(join(dir, f)))
        problems.push(`@bake-native/compiler: ${f} missing (pnpm --filter @bake-native/compiler build)`);
  }
  if (pkg.name === '@bake-native/codegen') {
    for (const f of ['dist/index.js', 'dist/index.d.ts'])
      if (!existsSync(join(dir, f)))
        problems.push(`@bake-native/codegen: ${f} missing (pnpm --filter @bake-native/codegen build)`);
  }
  if (pkg.name === 'bake-native') {
    for (const f of [
      'dist/bake.js',
      'dist/config.js',
      'dist/config.d.ts',
      'dist/compiler.js',
      'dist/fingerprint.js',
      'dist/fingerprint.d.ts',
    ])
      if (!existsSync(join(dir, f))) problems.push(`bake-native: ${f} missing (pnpm --filter bake-native build)`);
  }
  if (pkg.name === 'create-bake-app') {
    const screensDir = join(dir, 'dist/screens');
    for (const f of [
      'dist/bin.js',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/meta.json',
      'dist/screens/package.json',
      'dist/screens/BakeNativeScreen.native.ts',
    ])
      if (!existsSync(join(dir, f)))
        problems.push(`create-bake-app: ${f} missing (pnpm --filter create-bake-app build)`);
    // New mobile projects install this package from npm. Publish @bake-native/screens first.
    if (!dryRun && existsSync(join(screensDir, 'package.json'))) {
      const screens = JSON.parse(readFileSync(join(screensDir, 'package.json'), 'utf8'));
      const spec = `${screens.name}@${screens.version}`;
      const view = npm(['view', spec, 'version'], { cwd: dir });
      if (view.status !== 0 || view.stdout.trim() !== screens.version)
        problems.push(
          `create-bake-app: ${spec} is unavailable on npm. Publish ${spec} before releasing create-bake-app.`,
        );
    }
  }
  if (pkg.name === '@bake-native/react') {
    if (!existsSync(join(dir, 'dist/compiler.js')))
      problems.push('@bake-native/react: dist/compiler.js missing (pnpm --filter @bake-native/react build)');
  }
  if (pkg.name === '@bake-native/octane') {
    if (!existsSync(join(dir, 'dist/compiler.js')))
      problems.push('@bake-native/octane: dist/compiler.js missing (pnpm --filter @bake-native/octane build)');
  }
  if (pkg.name === '@bake-native/debugger-frontend') {
    for (const f of ['dist/front_end/inspector.html', 'dist/front_end/js_app.html'])
      if (!existsSync(join(dir, f)))
        problems.push(
          `@bake-native/debugger-frontend: ${f} missing (pnpm --filter @bake-native/debugger-frontend build)`,
        );
  }
}
if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}

// 3. Verify every packed package before staging any part of the release.
const out = resolve(values.out);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const tarballs = [];
for (const { dir, pkg } of packages) {
  const packed = pnpm(['pack', '--pack-destination', out], { cwd: dir }).trim().split('\n').pop().trim();
  const tarball = resolve(dir, packed);
  const { entries, manifest, manifests } = readTarball(tarball);
  const published = JSON.parse(manifest);
  const tarIssues = [];
  for (const [path, text] of Object.entries<any>(manifests))
    if (/"(workspace|catalog):/.test(text))
      tarIssues.push(`a workspace: or catalog: range in ${path.replace(/^package\//, '')}`);
  // npm refuses a provenance statement for a package whose repository is not the one that built it.
  const directory = relative(repo, dir).replaceAll('\\', '/');
  if (published.repository?.url !== REPOSITORY || published.repository?.directory !== directory)
    tarIssues.push(
      `repository must be { "url": "${REPOSITORY}", "directory": "${directory}" } (npm provenance), not ${JSON.stringify(published.repository ?? null)}`,
    );
  for (const [name, range] of Object.entries(published.optionalDependencies ?? {}))
    if (range !== version) tarIssues.push(`optional dependency ${name}@${range}, not ${version}`);
  // A toolchain package keeps os / cpu in publishConfig (no install warning on other hosts): the tarball must carry them.
  if (keyOf[pkg.name]) {
    const [os, cpu] = keyOf[pkg.name].split('-');
    if (
      JSON.stringify(published.os) !== JSON.stringify([os]) ||
      JSON.stringify(published.cpu) !== JSON.stringify([cpu])
    )
      tarIssues.push(
        `os ${JSON.stringify(published.os)} / cpu ${JSON.stringify(published.cpu)}, not ["${os}"] / ["${cpu}"]`,
      );
  }
  if (!entries.some((e) => /^package\/LICENSE/i.test(e.path))) tarIssues.push('no LICENSE in the tarball');
  if (!entries.some((e) => e.path === `package/${NOTICES}`))
    tarIssues.push(`no ${NOTICES} in the tarball (package.json "files")`);
  // Check the packed package, since the files allowlist can omit targets present in the checkout.
  const paths = new Set(entries.map((entry) => entry.path));
  function checkTarget(target) {
    if (typeof target === 'string') {
      if (!paths.has(`package/${target.replace(/^\.\//, '')}`)) tarIssues.push(`missing exported file ${target}`);
    } else if (target) {
      Object.values(target).forEach(checkTarget);
    }
  }
  checkTarget(published.exports);
  checkTarget(published.bin);
  if (pkg.name === 'bake-native') {
    // Gradle reads the bundled Maven repository outside Yarn's virtual filesystem.
    if (published.preferUnplugged !== true)
      tarIssues.push('bake-native needs preferUnplugged for Gradle to read the Android runtime under Yarn PnP');
    const runtime = `android/com/bakenative/bakenative/${version}/bakenative-${version}`;
    for (const ext of ['aar', 'pom', 'module']) {
      if (!paths.has(`package/${runtime}.${ext}`)) tarIssues.push(`missing Android runtime ${runtime}.${ext}`);
    }
  }
  if (
    [
      'bake-native',
      '@bake-native/compiler',
      '@bake-native/codegen',
      '@bake-native/react',
      '@bake-native/octane',
    ].includes(pkg.name) &&
    published.dependencies?.['@bake-native/core'] !== version
  )
    tarIssues.push(`${pkg.name} must depend on @bake-native/core@${version}`);
  if (pkg.name === '@bake-native/codegen' && published.dependencies?.['@bake-native/compiler'] !== version)
    tarIssues.push(`@bake-native/codegen must depend on @bake-native/compiler@${version}`);
  if (pkg.name === 'bake-native') {
    for (const dep of ['@bake-native/bundler-vite', '@bake-native/codegen', '@bake-native/compiler']) {
      if (published.dependencies?.[dep] !== version) tarIssues.push(`bake-native must depend on ${dep}@${version}`);
    }
  }
  if (keyOf[pkg.name]) {
    const bin = entries
      .map((e) => e.path)
      .filter((p) => p.startsWith('package/bin/'))
      .map((p) => p.slice('package/bin/'.length))
      .sort();
    const want = expectedFiles(keyOf[pkg.name]).sort();
    if (JSON.stringify(bin) !== JSON.stringify(want))
      tarIssues.push(`bin/ in the tarball is ${bin.join(', ') || 'empty'}, not ${want.join(', ')}`);
    // macOS and Linux run the tools from the install as it is unpacked: each must be executable
    // in the tarball (`pnpm pack` keeps the bit only for package.json publishConfig.executableFiles).
    if (!keyOf[pkg.name].startsWith('win32')) {
      const plain = entries
        .filter((e) => e.path.startsWith('package/bin/') && (e.mode & 0o111) !== 0o111)
        .map((e) => e.path.slice('package/'.length));
      if (plain.length)
        tarIssues.push(
          `${plain.join(', ')} ${plain.length === 1 ? 'is' : 'are'} not executable in the tarball (package.json publishConfig.executableFiles)`,
        );
    }
    // The prebuilt Apple runtime (compat.json "apple"): exactly its archive and runtime.json.
    const apple = entries
      .map((e) => e.path)
      .filter((p) => p.startsWith('package/apple/'))
      .map((p) => p.slice('package/apple/'.length))
      .sort();
    const wantApple = [...appleFiles(keyOf[pkg.name])].sort();
    if (JSON.stringify(apple) !== JSON.stringify(wantApple))
      tarIssues.push(`apple/ in the tarball is ${apple.join(', ') || 'empty'}, not ${wantApple.join(', ') || 'empty'}`);
  }
  if (tarIssues.length) {
    for (const t of tarIssues) console.error(`✗ ${pkg.name}: ${t}`);
    process.exit(1);
  }
  tarballs.push({ published, tarball, entries });
}

const summary = [];
for (const { published, tarball, entries } of tarballs) {
  const view = npm(['view', `${published.name}@${published.version}`, 'version'], { cwd: out });
  const onRegistry = view.status === 0 && view.stdout.trim() === published.version;
  if (onRegistry && dryRun)
    console.log(
      `! ${published.name}@${published.version} is already on the registry: a release must bump it (pnpm changeset)`,
    );
  else if (onRegistry) {
    console.log(`- ${published.name}@${published.version} is already on the registry: skipped`);
    summary.push({ name: published.name, version: published.version, skipped: 'already published' });
    continue;
  }
  const args = dryRun
    ? ['publish', tarball, '--access', 'public', '--tag', distTag, '--json', '--dry-run']
    : values.stage
      ? ['stage', 'publish', tarball, '--access', 'public', '--tag', distTag]
      : ['publish', tarball, '--access', 'public', '--tag', distTag];
  if (values.provenance) args.push('--provenance');
  // npm refuses even a dry run over a published version: the pack checks above still ran.
  const r: any = onRegistry ? { status: 0, stdout: '' } : npm(args, { cwd: out });
  if (r.status !== 0) {
    console.error(`✗ npm ${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
    process.exit(1);
  }
  if (!dryRun && r.stdout.trim()) console.log(r.stdout.trim());
  let info: Record<string, any> = {};
  try {
    const parsed = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
    info = parsed[published.name] ?? parsed;
  } catch {}
  const row = {
    name: published.name,
    version: published.version,
    tarball: basename(tarball),
    files: entries.length,
    size: info.size ?? readFileSync(tarball).length,
    unpackedSize: info.unpackedSize ?? entries.reduce((n, e) => n + e.size, 0),
    dependencies: published.dependencies ?? {},
    peerDependencies: published.peerDependencies ?? {},
    optionalDependencies: published.optionalDependencies ?? {},
  };
  summary.push(row);
  const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
  const prefix = dryRun ? '(dry run) ' : values.stage ? '(staged) ' : '(published) ';
  console.log(
    `${prefix}${row.name}@${row.version} → ${distTag}: ${row.files} files, ${kb(row.size)} packed, ${kb(row.unpackedSize)} unpacked  (${relative(repo, tarball)})`,
  );
}
writeFileSync(
  join(out, 'summary.json'),
  JSON.stringify({ version, distTag, dryRun, packages: summary }, null, 2) + '\n',
);
