#!/usr/bin/env node
/**
 * End-to-end scaffolding smoke check: packs the workspace's public npm packages into real
 * tarballs, runs the packed `create-bake-app` outside the monorepo for every renderer × template
 * matrix entry, installs real standalone `node_modules/` (no monorepo symlinks), and verifies
 * typecheck (`tsc --noEmit`), `bake build --target web`, `bake build --target android`,
 * standalone `bake dev` round-1 HMR bundling (`buildNativeDev`), and the native Intl library an app
 * builds from the JSI files in the packed `bake-native`.
 *
 * Usage:
 *   node tools/check-scaffold.ts [--only react-router,react-blank] [--keep]
 */
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildPackedIntlLibrary } from './packed-intl-library.ts';

export interface ScaffoldCase {
  id: string;
  renderer: 'react' | 'octane';
  template: 'blank' | 'router' | 'shadcn';
  extraArgs: string[];
  expectsEdgeToEdge: boolean;
}

export interface ScaffoldOptions {
  only: string[] | null;
  keep: boolean;
}

export const WORKSPACE_PACK_DIRS = [
  'packages/core',
  'packages/bundler-vite',
  'packages/compiler',
  'packages/codegen',
  'packages/debugger-frontend',
  'packages/screens',
  'packages/router-core',
  'packages/react',
  'packages/octane',
  'packages/react-router',
  'packages/octane-router',
  'packages/cli',
  'packages/create-bake-app',
] as const;

export function scaffoldMatrix(): ScaffoldCase[] {
  return [
    { id: 'react-blank', renderer: 'react', template: 'blank', extraArgs: [], expectsEdgeToEdge: false },
    { id: 'react-router', renderer: 'react', template: 'router', extraArgs: [], expectsEdgeToEdge: true },
    {
      id: 'react-shadcn',
      renderer: 'react',
      template: 'shadcn',
      extraArgs: ['--theme', 'teal'],
      expectsEdgeToEdge: false,
    },
    { id: 'octane-blank', renderer: 'octane', template: 'blank', extraArgs: [], expectsEdgeToEdge: false },
    { id: 'octane-router', renderer: 'octane', template: 'router', extraArgs: [], expectsEdgeToEdge: true },
    { id: 'octane-shadcn', renderer: 'octane', template: 'shadcn', extraArgs: [], expectsEdgeToEdge: false },
  ];
}

export function parseScaffoldArgs(argv: string[]): ScaffoldOptions {
  let only: string[] | null = null;
  let keep = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--keep') {
      keep = true;
    } else if (arg === '--only' && argv[i + 1]) {
      only = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith('--only=')) {
      only = arg
        .slice('--only='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { only, keep };
}

/**
 * Rewrites `@bake-native/*` and `bake-native` references in a scaffolded app's `package.json`
 * to local `file:` tarballs packed from the current checkout, including `overrides` so
 * transitive workspace peers (e.g. `@bake-native/router-core`, `@bake-native/screens`) also
 * resolve from the PR's packed tarballs rather than stale npm versions.
 */
export function rewriteScaffoldPackageJson(
  pkg: Record<string, any>,
  tarballs: Record<string, string>,
): Record<string, any> {
  const next: Record<string, any> = structuredClone(pkg);
  const rewriteSection = (section: Record<string, string> | undefined) => {
    if (!section) return;
    for (const name of Object.keys(section)) {
      if (tarballs[name]) {
        section[name] = `file:${tarballs[name]}`;
      }
    }
  };
  rewriteSection(next.dependencies);
  rewriteSection(next.devDependencies);
  const overrides: Record<string, string> = { ...(next.overrides ?? {}) };
  for (const [name, tgz] of Object.entries(tarballs)) {
    if (name === 'create-bake-app') continue;
    overrides[name] = `file:${tgz}`;
  }
  next.overrides = overrides;
  return next;
}

const PLACEHOLDER_RE = /__[A-Z0-9_]{3,}__/;

/** Validates generated host and config files before installing/building. */
export function verifyScaffoldFiles(appDir: string, entry: ScaffoldCase): string[] {
  const problems: string[] = [];
  const required = [
    'package.json',
    'bake.config.ts',
    'ios/App/App.swift',
    'android/app/src/main/kotlin/MainActivity.kt',
  ];
  for (const rel of required) {
    const abs = join(appDir, rel);
    if (!existsSync(abs)) {
      problems.push(`missing required file: ${rel}`);
      continue;
    }
    const content = readFileSync(abs, 'utf8');
    const leaked = content.match(PLACEHOLDER_RE);
    if (leaked) {
      problems.push(`${rel} contains unreplaced placeholder ${leaked[0]}`);
    }
  }

  const appSwiftPath = join(appDir, 'ios/App/App.swift');
  if (existsSync(appSwiftPath)) {
    const swift = readFileSync(appSwiftPath, 'utf8');
    if (!/isNavigationBarHidden\s*=\s*true/.test(swift)) {
      problems.push('ios/App/App.swift must hide the default empty navigation bar (nav.isNavigationBarHidden = true)');
    }
    if (!swift.includes('registerBakeViews()')) {
      problems.push('ios/App/App.swift missing registerBakeViews()');
    }
    if (entry.expectsEdgeToEdge && !swift.includes('rootView.ignoresSafeArea = true')) {
      problems.push(`ios/App/App.swift expected rootView.ignoresSafeArea = true for ${entry.id}`);
    }
  }

  const mainKtPath = join(appDir, 'android/app/src/main/kotlin/MainActivity.kt');
  if (existsSync(mainKtPath)) {
    const kt = readFileSync(mainKtPath, 'utf8');
    if (!kt.includes('registerBakeViews()')) {
      problems.push('MainActivity.kt missing registerBakeViews()');
    }
    if (entry.expectsEdgeToEdge && !kt.includes('ignoresSafeArea = true')) {
      problems.push(`MainActivity.kt expected ignoresSafeArea = true for ${entry.id}`);
    }
  }

  return problems;
}

function runCmd(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; label: string }) {
  const t0 = performance.now();
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const sec = ((performance.now() - t0) / 1000).toFixed(1);
  if (r.status !== 0) {
    const tail = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split('\n').slice(-40).join('\n');
    throw new Error(`${opts.label} failed (exit ${r.status}, ${sec}s):\n${tail}`);
  }
  console.log(`  ok (${sec}s) ${opts.label}`);
}

function packWorkspace(repo: string, outDir: string): Record<string, string> {
  mkdirSync(outDir, { recursive: true });
  const tarballs: Record<string, string> = {};
  for (const rel of WORKSPACE_PACK_DIRS) {
    const pkgDir = join(repo, rel);
    const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    const before = new Set(readdirSync(outDir));
    runCmd('pnpm', ['pack', '--pack-destination', outDir], {
      cwd: pkgDir,
      label: `pack ${manifest.name}`,
    });
    const added = readdirSync(outDir).filter((f) => !before.has(f) && f.endsWith('.tgz'));
    if (added.length !== 1) {
      throw new Error(`Expected 1 tarball for ${manifest.name}, found ${added.join(', ') || 'none'}`);
    }
    tarballs[manifest.name] = join(outDir, added[0]);
  }
  return tarballs;
}

function extractTarball(tgz: string, destDir: string) {
  mkdirSync(destDir, { recursive: true });
  execFileSync('tar', ['-xzf', tgz, '-C', destDir, '--strip-components=1'], { stdio: 'inherit' });
}

export async function runScaffoldCheck(argv = process.argv.slice(2)) {
  const opts = parseScaffoldArgs(argv);
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const allCases = scaffoldMatrix();
  const cases = opts.only
    ? allCases.filter((c) => opts.only!.includes(c.id))
    : allCases;
  if (cases.length === 0) {
    throw new Error(`No scaffold cases matched --only=${opts.only?.join(',')}. Valid: ${allCases.map((c) => c.id).join(', ')}`);
  }

  const workRoot = mkdtempSync(join(tmpdir(), 'bake-scaffold-check-'));
  console.log(`▸ Scaffold smoke check (${cases.map((c) => c.id).join(', ')})`);
  console.log(`  workspace: ${workRoot}`);

  try {
    // 1. Build JS packages so packed tarballs reflect current source
    runCmd(
      'pnpm',
      [
        '--filter',
        '@bake-native/compiler',
        '--filter',
        '@bake-native/debugger-frontend',
        '--filter',
        '@bake-native/bundler-vite',
        '--filter',
        '@bake-native/codegen',
        '--filter',
        'bake-native',
        '--filter',
        '@bake-native/react',
        '--filter',
        '@bake-native/octane',
        '--filter',
        'create-bake-app',
        'build',
      ],
      { cwd: repo, label: 'build workspace JS packages' },
    );

    // 2. Pack all workspace packages into real npm tarballs
    const tarballsDir = join(workRoot, 'tarballs');
    const tarballs = packWorkspace(repo, tarballsDir);

    // 3. Extract packed create-bake-app into an isolated tool directory
    const cliDir = join(workRoot, 'create-bake-app');
    extractTarball(tarballs['create-bake-app'], cliDir);
    const cliManifest = JSON.parse(readFileSync(join(cliDir, 'package.json'), 'utf8'));
    const binRel =
      typeof cliManifest.bin === 'string' ? cliManifest.bin : cliManifest.bin?.['create-bake-app'];
    const createBin = binRel ? resolve(cliDir, binRel) : '';
    if (!createBin || !existsSync(createBin)) {
      throw new Error(`Packed create-bake-app missing declared bin entrypoint (${binRel ?? 'unset'})`);
    }

    await runScaffoldCases(cases, { workRoot, createBin, tarballs });

    console.log(`\n✓ Scaffold smoke check passed (${cases.length}/${cases.length} templates)`);
  } finally {
    if (!opts.keep) {
      rmSync(workRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } else {
      console.log(`Kept scaffold workspace at: ${workRoot}`);
    }
  }
}

interface PackedWorkspace {
  workRoot: string;
  createBin: string;
  tarballs: Record<string, string>;
}

export async function runScaffoldCases(
  cases: ScaffoldCase[],
  packed: PackedWorkspace,
  worker = fileURLToPath(import.meta.url),
) {
  async function run(entry: ScaffoldCase) {
    const temp = join(packed.workRoot, 'tmp', entry.id);
    try {
      mkdirSync(temp, { recursive: true });
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [worker, '--scaffold-case', JSON.stringify({ ...packed, entry })],
        { env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp } },
      );
      process.stdout.write(stdout);
      process.stderr.write(stderr);
    } catch (error) {
      const { stdout, stderr, message } = error as Error & { stdout?: string; stderr?: string };
      throw new Error(`[${entry.id}] ${stdout ?? ''}${stderr || message}`);
    }
  }

  // Drain both children before removing the workspace, even if one fails first.
  for (let i = 0; i < cases.length; i += 2) {
    const results = await Promise.allSettled(cases.slice(i, i + 2).map(run));
    const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason.message] : []);
    if (errors.length) throw new Error(errors.join('\n'));
  }
}

async function runCase({ entry, workRoot, createBin, tarballs }: PackedWorkspace & { entry: ScaffoldCase }) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  // Load buildNativeDev, loadBakeConfig, defaultHermesc & nativeTool from built checkout internal entrypoint
  const { buildNativeDev, defaultHermesc, loadBakeConfig, nativeTool } = await import(
    join(repo, 'packages/cli/dist/internal.js')
  );
  const hermesc = process.env.BAKE_HERMESC || defaultHermesc();
  if (!hermesc) {
    throw new Error('hermesc not found. Set BAKE_HERMESC or install @bake-native/toolchain-*');
  }
  const cssLint = process.env.BAKE_CSS_LINT || nativeTool('bake-css-lint');

  const npmCache = join(workRoot, 'npm-cache', entry.id);
  mkdirSync(npmCache, { recursive: true });
  const appEnv: NodeJS.ProcessEnv = {
    ...process.env,
    BAKE_HERMESC: hermesc,
    ...(cssLint ? { BAKE_CSS_LINT: cssLint } : {}),
    npm_config_cache: npmCache,
    npm_config_audit: 'false',
    npm_config_fund: 'false',
  };

  const appsDir = join(workRoot, 'apps');
  mkdirSync(appsDir, { recursive: true });

  console.log(`\n▸ [${entry.id}] scaffolding + standalone install + build + dev HMR`);
  const appDir = join(appsDir, entry.id);
  runCmd(
    process.execPath,
    [
      createBin,
      entry.id,
      '--renderer',
      entry.renderer,
      '--template',
      entry.template,
      '--targets',
      'web,ios,android',
      '--yes',
      ...entry.extraArgs,
    ],
    { cwd: appsDir, env: appEnv, label: `create-bake-app ${entry.id}` },
  );

  const problems = verifyScaffoldFiles(appDir, entry);
  if (problems.length > 0) {
    throw new Error(`${entry.id} template verification failed:\n  - ${problems.join('\n  - ')}`);
  }
  console.log(`  ok template invariants (${entry.id})`);

  const pkgPath = join(appDir, 'package.json');
  const rewritten = rewriteScaffoldPackageJson(JSON.parse(readFileSync(pkgPath, 'utf8')), tarballs);
  writeFileSync(pkgPath, JSON.stringify(rewritten, null, 2) + '\n');

  // Real standalone npm install (no monorepo symlinks!)
  runCmd('npm', ['install', '--no-audit', '--no-fund'], {
    cwd: appDir,
    env: appEnv,
    label: `npm install (${entry.id})`,
  });

  if (entry.id === 'octane-blank') {
    if (existsSync(join(appDir, 'node_modules/@bake-native/react'))) throw new Error('Octane pulled in React');
    writeFileSync(
      join(appDir, 'intrinsics.tsx'),
      `import { Slider, Svg, WebView } from '@bake-native/octane';
       const screen = <view><pressable ref={v => v?.setOpacity(1)}><text numberOfLines={1}>ok</text></pressable>
         <svg><path d="M0 0" /></svg><webview uri="about:blank" onLoad={() => {}} />
         <Slider /><Svg /><WebView uri="about:blank" /></view>;
       // @ts-expect-error SVG coordinates do not belong to text.
       const badText = <text x={1} />;
       // @ts-expect-error The public property is uri.
       const badView = <WebView sourceUrl="about:blank" />;`,
    );
    runCmd(process.execPath, [
      join(repo, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--jsx', 'react-jsx',
      '--jsxImportSource', '@bake-native/octane', '--module', 'esnext', '--moduleResolution', 'bundler',
      '--target', 'es2022', 'intrinsics.tsx',
    ], { cwd: appDir, env: appEnv, label: 'typecheck packed Octane intrinsics' });
  }

  if (entry.id === 'react-blank') {
    console.log('  building Intl library from the packed files');
    const tIntl = performance.now();
    const issues = await buildPackedIntlLibrary(appDir);
    if (issues.length) throw new Error(`the packed Intl library files:\n  - ${issues.join('\n  - ')}`);
    console.log(`  ok (${((performance.now() - tIntl) / 1000).toFixed(1)}s) Intl library from the packed files`);
  }

  // Typecheck generated app (required for React templates; Octane uses .tsrx compiled by bake build)
  const hasTsc = existsSync(join(appDir, 'node_modules/.bin/tsc'));
  if (entry.renderer === 'react' && !hasTsc) {
    throw new Error(`${entry.id} missing local tsc binary after npm install`);
  }
  if (hasTsc) {
    runCmd('npx', ['--no-install', 'tsc', '--noEmit'], {
      cwd: appDir,
      env: appEnv,
      label: `tsc --noEmit (${entry.id})`,
    });
  }

  // Production web build
  runCmd('npx', ['--no-install', 'bake', 'build', '--target', 'web'], {
    cwd: appDir,
    env: appEnv,
    label: `bake build --target web (${entry.id})`,
  });

  // Production native Android bundle (Rollup + AOT fail-closed + CSS lint + Frame-0 bake + Hermes .hbc)
  runCmd('npx', ['--no-install', 'bake', 'build', '--target', 'android'], {
    cwd: appDir,
    env: appEnv,
    label: `bake build --target android (${entry.id})`,
  });

  // Standalone `bake dev` native HMR round 1 (catches ~node_modules/... DEV_ONLY_MODULE regressions!)
  const tDev = performance.now();
  const devOut = join(appDir, '.bake/dev/1');
  console.log(`  [${entry.id}] standalone bake dev HMR`);
  const cfg = await loadBakeConfig(appDir);
  // `bake dev` sets this for a watching session. Tailwind writes other CSS for development.
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  const devRes = await buildNativeDev(
    {
      ...cfg,
      command: 'dev',
      root: appDir,
      out: devOut,
      targets: ['android'],
      hermesc,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      viewport: '390x844',
      json: true,
      locales: [],
    },
    'android',
  ).finally(() => {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  });
  const hbcPath = join(devRes.dir, 'app.hbc');
  if (devRes.kind !== 'full' || !existsSync(hbcPath) || statSync(hbcPath).size === 0) {
    throw new Error(`${entry.id} standalone dev build did not emit non-empty app.hbc at ${hbcPath}`);
  }
  console.log(`  ok (${((performance.now() - tDev) / 1000).toFixed(1)}s) standalone bake dev HMR (${entry.id})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv[2] === '--scaffold-case' ? runCase(JSON.parse(process.argv[3])) : runScaffoldCheck();
  check.catch((err) => {
    console.error(`\n✗ Scaffold smoke check failed:\n${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
