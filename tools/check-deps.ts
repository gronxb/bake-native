#!/usr/bin/env node
// The package dependency rules, checked on every publishable
// (non-private) workspace package:
//   node tools/check-deps.ts [package-dir...]   (part of pnpm check, --quick too)
// 1. Test tools (e2e.com, Playwright, Vitest, ...) are never a dependency or peer of a published
//    package. Test helpers live in @bake-native/testing (private, repository-internal), which may
//    depend on them.
// 2. Only bundler adapter packages (@bake-native/bundler-*) ship a bundler. @bake-native/bundler-vite owns Vite for both web and native targets.
// 3. Only renderer packages depend on their framework. Shared features expose no renderer subpaths.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The one package allowed to depend on test tools. */
export const TESTING_PACKAGE = '@bake-native/testing';
const frameworks = readdirSync(join(repo, 'packages')).filter((dir) => {
  const file = join(repo, 'packages', dir, 'package.json');
  return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).exports?.['./renderer'];
});
function rendererOf(name) {
  return frameworks.find(
    (framework) =>
      name === `@bake-native/${framework}` ||
      name.startsWith(`@bake-native/${framework}-`) ||
      (name.startsWith('@bake-native/') && name.endsWith(`-${framework}`)),
  );
}
const runtimeOwners = new Map([
  ['react-dom', 'react'],
  ['react-reconciler', 'react'],
  ['@octanejs/app-core', 'octane'],
]);

const TEST_TOOLS = [
  /^@e2e-dev\//,
  /^e2e$/,
  /^playwright(-core)?$/,
  /^@playwright\//,
  /^vitest$/,
  /^@vitest\//,
  /^jest$/,
  /^@jest\//,
  /^mocha$/,
  /^@testing-library\//,
];
const BUNDLERS = [
  /^vite$/,
  /^@vitejs\//,
  /^rollup$/,
  /^@rollup\//,
  /^rolldown$/,
  /^webpack$/,
  /^esbuild$/,
  /^@rspack\/core$/,
  /^parcel$/,
  /^tsdown$/,
  /^tsup$/,
  /^@farmfe\/core$/,
];
const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];

const matches = (patterns, name) => patterns.some((re) => re.test(name));
/** A test tool (never a runtime dependency of a published package or an app). */
export const isTestTool = (name) => matches(TEST_TOOLS, name);
/** A bundler (the app's own dev tool, never a runtime dependency or peer). */
export const isBundler = (name) => matches(BUNDLERS, name);

/** The rule violations of one package.json, each `{ rule, message }`; [] when it follows them. */
export function checkManifest(pkg) {
  const issues = [];
  if (pkg.private === true) return issues;
  const name = pkg.name ?? '(unnamed)';
  const renderer = rendererOf(name);
  const screens = '@bake-native/screens';
  if (name === screens && RUNTIME_FIELDS.some((field) => pkg[field]?.['@bake-native/router-core'])) {
    issues.push({
      rule: 'screens-router',
      message: `${name}: keep history in the router. Screens accepts external entries.`,
    });
  }
  if (renderer && name === `@bake-native/${renderer}-router`) {
    if (
      !pkg.peerDependencies?.[screens] ||
      pkg.peerDependenciesMeta?.[screens]?.optional ||
      pkg.dependencies?.[screens] ||
      pkg.optionalDependencies?.[screens]
    ) {
      issues.push({ rule: 'screens-peer', message: `${name}: declare ${screens} only as a required runtime peer.` });
    }
  }
  for (const path of Object.keys(pkg.exports ?? {})) {
    if (path.split('/').some((part) => frameworks.includes(part))) {
      issues.push({
        rule: 'renderer-subpath',
        message: `${name}: move ${path} into the renderer package or an independent renderer binding.`,
      });
    }
    if (path.split('/').some((part) => part !== '.' && /test/i.test(part))) {
      issues.push({
        rule: 'test-subpath',
        message: `${name}: export subpath "${path}" must not contain "test". Ship testing utilities in a dedicated package (such as @bake-native/testing-react or @bake-native/testing-octane) instead of a subpath.`,
      });
    }
  }
  for (const field of RUNTIME_FIELDS) {
    for (const dep of Object.keys(pkg[field] ?? {})) {
      const owner = frameworks.includes(dep) ? dep : (runtimeOwners.get(dep) ?? rendererOf(dep));
      if ((name === 'bake-native' || name.startsWith('@bake-native/')) && owner && owner !== renderer) {
        issues.push({
          rule: 'framework-neutral',
          message: `${name}: ${field} includes ${dep}. Move this requirement to the renderer adapter that uses it.`,
        });
      }
      if (matches(TEST_TOOLS, dep) && name !== TESTING_PACKAGE) {
        issues.push({
          rule: 'test-tool',
          message:
            `${name}: ${field} has the test tool ${dep}. Installing ${name} must not pull in test tools. ` +
            `Move the code that imports it to ${TESTING_PACKAGE} (a regular dependency there), ` +
            `and keep ${dep} in devDependencies here if this package's own tests need it.`,
        });
      }
      const bundlerAdapter = name === '@bake-native/bundler-vite' && field === 'dependencies' && dep === 'vite';
      if (matches(BUNDLERS, dep) && !bundlerAdapter) {
        issues.push({
          rule: 'bundler',
          message: `${name}: ${field} has the bundler ${dep}. Only @bake-native/bundler-vite ships Vite. Keep build tools in devDependencies.`,
        });
      }
    }
  }
  for (const framework of frameworks) {
    const field = ['dependencies', 'optionalDependencies'].find((key) => pkg[key]?.[framework]);
    if (field) {
      issues.push({
        rule: `${framework}-peer`,
        message: `${name}: ${framework} is in ${field}. Declare it in peerDependencies so the app supplies one copy.`,
      });
    }
    if (renderer !== framework) continue;
    if (!pkg.peerDependencies?.[framework] || pkg.peerDependenciesMeta?.[framework]?.optional) {
      issues.push({
        rule: `${framework}-peer`,
        message: `${name}: ${framework} must be a required peer. Add it to peerDependencies and remove any optional flag.`,
      });
    }
    if (framework === 'octane' && pkg.peerDependencies?.octane && pkg.peerDependencies.octane !== 'catalog:octane') {
      issues.push({
        rule: 'octane-version',
        message: `${name}: use the catalog:octane peer range pinned in compat.json.`,
      });
    }
  }
  const runtime = RUNTIME_DEPENDENCIES[name];
  if (runtime) {
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      if (runtime.includes(dep)) continue;
      issues.push({
        rule: 'bundled-deps',
        message:
          `${name}: dependencies has ${dep}. CLI-only JavaScript is bundled by tsdown: move ${dep} to ` +
          `devDependencies. A package an installed app must resolve at run time goes into RUNTIME_DEPENDENCIES in ` +
          `tools/check-deps.ts, with why.`,
      });
    }
    for (const dep of runtime) {
      if (pkg.dependencies?.[dep]) continue;
      issues.push({ rule: 'bundled-deps', message: `${name}: dependencies has no ${dep}. ${RUNTIME_WHY[dep]}` });
    }
  }
  if (name === '@bake-native/core') {
    if (pkg.bin && Object.keys(pkg.bin).length > 0) {
      issues.push({
        rule: 'core-no-bin',
        message: `${name}: bin entries belong in bake-native, not @bake-native/core.`,
      });
    }
    for (const subpath of Object.keys(pkg.exports ?? {})) {
      if (CORE_EXPORTS.has(subpath)) continue;
      issues.push({
        rule: 'core-exports',
        message:
          `${name}: unexpected export subpath ${subpath}. Keep @bake-native/core minimal ` +
          `(${[...CORE_EXPORTS].join(', ')}); export public APIs from "." or internal renderer/CLI helpers from "./host".`,
      });
    }
  }
  return issues;
}

/** The bounded export surface of @bake-native/core (see AGENTS.md: Package boundaries & subpaths). */
export const CORE_EXPORTS = new Set([
  '.',
  './host',
  './host-runtime',
  './ui.css',
  './native-globals',
  './tsconfig.native.json',
  './package.json',
]);

/** The runtime dependencies of bundled CLI packages: everything else they use is bundled. */
export const RUNTIME_DEPENDENCIES = {
  '@bake-native/bundler-vite': ['vite'],
  '@bake-native/codegen': ['@bake-native/compiler', '@bake-native/core'],
  '@bake-native/compiler': ['@bake-native/core', '@tsrx/oxc', 'magic-string', 'postcss-selector-parser'],
  '@bake-native/core': [],
  '@bake-native/debugger-frontend': [],
  '@bake-native/plugin-rozenite': [],
  'bake-native': [
    '@bake-native/bundler-vite',
    '@bake-native/codegen',
    '@bake-native/compiler',
    '@bake-native/core',
    '@bake-native/debugger-frontend',
  ],
  'create-bake-app': [],
};
const RUNTIME_WHY = {
  vite: '@bake-native/bundler-vite supplies the tested Vite build and dev server, including its native Rolldown binaries.',
  '@bake-native/bundler-vite':
    'The CLI delegates web, native, worker, and dev server bundling to the @bake-native/bundler-vite adapter.',
  '@bake-native/codegen':
    'The CLI delegates native module/view spec codegen, linking, dependency checks, permissions, and registry operations to @bake-native/codegen.',
  '@bake-native/compiler':
    'The CLI and codegen delegate static analysis, fail-closed checks, CSS lowering, resumable QRL extraction, and Intl compilation to @bake-native/compiler.',
  '@bake-native/core': 'The CLI, compiler, and codegen read core runtime files, contracts, and host helpers from @bake-native/core.',
  '@bake-native/debugger-frontend':
    'The CLI serves the zero-dependency Chromium DevTools frontend static assets from @bake-native/debugger-frontend over HTTP.',
  '@tsrx/oxc':
    'The compiler loads its platform binary (@tsrx/oxc-<platform>) at run time, which a bundle cannot ' +
    'carry: keep @tsrx/oxc a direct dependency.',
  'postcss-selector-parser':
    '@bake-native/compiler parses CSS selectors at build time to distinguish primitive tags from classes and attributes.',
  'magic-string':
    '@bake-native/compiler rewrites source code with source maps (canvas dependency guards) using magic-string.',
};

/** The private test-helper package's own rule: it is never published. */
export function checkTestingPackage(pkg) {
  if (pkg.name !== TESTING_PACKAGE || pkg.private === true) return [];
  return [
    {
      rule: 'testing-private',
      message: `${TESTING_PACKAGE}: "private": true is missing. Test helpers stay inside this repository and are never published.`,
    },
  ];
}

/** The workspace package directories (pnpm-workspace.yaml: `dir` and `dir/*` entries). */
export function workspaceDirs(root = repo) {
  const yaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const block = yaml.split(/^packages:\s*$/m)[1] ?? '';
  const dirs = [];
  for (const line of block.split('\n')) {
    if (/^\S/.test(line)) break;
    const m = line.match(/^\s*-\s*['"]?([^'"#\s]+)['"]?/);
    if (!m) continue;
    if (m[1].endsWith('/*')) {
      const parent = join(root, m[1].slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const e of readdirSync(parent, { withFileTypes: true }))
        if (e.isDirectory()) dirs.push(join(parent, e.name));
    } else dirs.push(join(root, m[1]));
  }
  return dirs.filter((dir) => existsSync(join(dir, 'package.json')));
}

/** Checks the package directories; returns the issues with their package.json paths. */
export function checkDirs(dirs) {
  return dirs.flatMap((dir) => {
    const file = join(dir, 'package.json');
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    return [...checkManifest(pkg), ...checkTestingPackage(pkg)].map((issue) => ({ ...issue, file }));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dirs = args.length ? args.map((a) => resolve(a)) : workspaceDirs();
  const issues = checkDirs(dirs);
  for (const { file, rule, message } of issues) console.error(`${relative(process.cwd(), file)} [${rule}] ${message}`);
  if (issues.length) {
    console.error(`\n${issues.length} package dependency rule violation(s).`);
    process.exit(1);
  }
  console.log(`package dependency rules: ${dirs.length} packages ok`);
}
