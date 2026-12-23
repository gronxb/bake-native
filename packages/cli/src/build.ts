// One bundling engine for every target: Vite + Octane's official plugin.
//
//   web                       DOM target, ordinary Vite SPA (ESM, hashed assets) -> dist/web/
//   ios / android / mac / windows   universal target, one classic script (IIFE) per target with
//                             import.meta.env.BAKE_TARGET defined (platform branches are
//                             dead-code eliminated), then hermesc -> app.hbc.
//                             -> dist/<target>/{app.js, app.hbc, app.css, manifest.json}
//
// --bake previews each target's bundle in a Node VM with the Signal mock host. encodeBaked
// writes the node tree, styles and CSS as a binary `.baked`, leaving layout to the device. The snapshot
// carries the identity of that target's app.hbc. The manifest records each baked screen under
// frames/ and pairs the baked default screen with frame.baked. A dynamic default has no frame.
//
// bake package spm packages ios for brownfield apps as a Swift package, dist/ios-spm/:
//   <Product>.xcframework   the bundle as framework resources + a generated entry point
//                           (`<Product>View()`, `<Product>.makeViewController()`, `<Product>.bundle`)
//   BakeNative.xcframework     the runtime (BakeNativeKit / BakeNativeAppKit, Hermes inside), built once
//                           and cached (tools/build-xcframework), or --runtime / $BAKE_RUNTIME_XCFRAMEWORK
//   Package.swift           product <Product> = both binaries (local paths)
//   Package.remote.swift    the same with url: + checksum: for the zips next to it
// --embed-runtime compiles the runtime into <Product>.xcframework instead (one binary, no
// BakeNative.xcframework): simplest for a single feature, but every embedded feature carries its own
// copy of the runtime and Hermes.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { loadBuildTools, loadRendererCompiler, selectRenderer } from './build-tools.js';
import { appModules, parseModuleSpec, readLock, webSpec } from '@bake-native/codegen';
import { coreSource as here, NATIVE_RENDERER } from './toolchain.js';
import { resolveAppPackageConfig, RUNTIME_VERSION } from './package.js';
import { COMPAT, assertCompatible, hermescBytecode, hermescPackage } from './compat.js';
import { sha256 } from './native-chunks.ts';
import { packageXCFramework, writeAppPackages, applePackageRuntime } from './build-package.ts';
import { unavailableModules } from './build-checks.ts';
import { octaneRenderer, type BuildTools } from './build-bundle.ts';
import { reporter, terminalColor } from './terminal.ts';
import { printReport } from './build-report.ts';
import { runAppTypecheck, type TypecheckResult } from './typecheck-pass.ts';
import { buildWeb } from './build-web.ts';
import { BUILD_FAVICON_FILE, withFavicon } from './web-favicon.ts';
import { buildNative } from './build-native.ts';
import { type NativeDevState, type NativeDevResult } from './build-hmr.ts';
import { PACKAGED_TARGETS } from './build-modules.ts';
export { bakePrelude } from './build-hermes.ts';
export { webPlugins, webAppFindings } from './build-web.ts';
export { bakeNativeCheckout } from './build-modules.ts';
export type { NativeDevState, NativeDevResult } from './build-hmr.ts';

export {
  type BuildTools,
  REMOVED_MODULES,
  builtInViews,
  defines,
  stripJsonc,
  tsconfigPathsPlugin,
} from './build-bundle.ts';
export { failClosed, throwErrors, type BuildFinding } from './build-checks.ts';

interface TargetResult {
  ok: boolean;
  ms: number;
  dir?: string;
  entry?: string;
  checked?: boolean;
  diagnostics?: string[];
  warnings?: string[];
  errors?: any[];
  artifacts?: Record<string, string>;
  registration?: any;
  webOnly?: { entry: string; css: string[] }[];
  [key: string]: any;
}

export interface BuildReport {
  ok: boolean;
  targets: Record<string, TargetResult>;
  diagnostics: string[];
  compiled: string;
  compileMs: number;
  aot?: any;
  aotText?: string;
  typecheck?: TypecheckResult;
  packages?: Record<string, any>;
  standalone?: string;
  standaloneMode?: 'prebuilt' | 'source';
  standaloneInstaller?: string;
  standaloneInstallers?: string[];
  standaloneUpdateManifest?: string;
  config?: string | null;
  [key: string]: any;
}

// ---------------------------------------------------------------- project

/** Writes `file` only when its content differs, through a rename: builds of the same root for
 *  different targets run in parallel (pnpm check) and must never read a half-written entry. */
function writeEntry(file: string, content: string | Buffer): void {
  if (
    existsSync(file) &&
    (typeof content === 'string' ? readFileSync(file, 'utf8') === content : readFileSync(file).equals(content))
  )
    return;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

/** Stage app-owned fonts under URL-safe names. Both renderers then use the usual CSS asset pipeline. */
function configuredFontStyles(gen: string, settings: any[]): string[] {
  return settings.map((face: any) => {
    if (typeof face === 'string') return join(here, '..', 'fonts', face + '.css');
    const bytes = face.read();
    const ext = extname(face.file).toLowerCase();
    const stem = basename(face.file, extname(face.file)).replace(/[^a-z0-9_-]/gi, '_') || 'font';
    const asset = stem + ext;
    const dir = join(gen, 'fonts', sha256(bytes).slice(0, 16));
    mkdirSync(dir, { recursive: true });
    writeEntry(join(dir, asset), bytes);
    const css = `@font-face { font-family: ${JSON.stringify(face.family)}; src: url("./${asset}"); font-weight: ${face.weight}; font-style: ${face.style}; }\n`;
    const sheet = join(dir, `${sha256(css).slice(0, 16)}.css`);
    writeEntry(sheet, css);
    return sheet;
  });
}

/**
 * Generated entries live in <root>/.bake; the app is src/App.tsrx (+ src/styles.css). `styles`
 * (`bake build --style`) are global stylesheets loaded between the control baseline and the app's
 * own CSS: package specifiers or absolute paths.
 */
export function prepare(
  root: string,
  styles: string[] = [],
  locales: string[] = [],
  renderer?: string,
  fontSettings: any[] = [],
  adapterStyles: string[] = [],
  screens?: {
    names: string[];
    defaultScreen: string;
    entries: { name: string; entry?: string; default: boolean }[];
    allHaveEntries: boolean;
  },
  /** The app icon (bake.config.ts `app.icon`, an absolute PNG path): the web page's favicon. */
  webIcon?: string,
): string {
  const react = renderer === 'react';
  const source = react ? 'src/App.tsx' : 'src/App.tsrx';
  const gen = join(root, '.bake');
  mkdirSync(gen, { recursive: true });
  // Control baseline first (same on every target), then --style sheets, then the app's global CSS.
  const sheets = [
    ...[...configuredFontStyles(gen, fontSettings), ...styles].map((s) => `import ${JSON.stringify(s)};`),
    existsSync(join(root, 'src/styles.css')) ? `import '../src/styles.css';` : '',
  ];
  const controls = `import ${JSON.stringify(join(here, 'controls.css'))};`;
  // The adapter's own stylesheets come before the app's, on every target (React: the defaults of
  // View and Text, which the app's rules override).
  const css = [controls, ...adapterStyles.map((s) => `import ${JSON.stringify(s)};`), ...sheets].join('\n');
  const hasScreenEntries = Boolean(screens?.entries.some((s) => s.entry));
  let entryImports: string;
  let pickComponent: string;
  if (hasScreenEntries && screens) {
    const screenRuntimeImport = `import { screen as __bakeScreen } from ${JSON.stringify(join(here, 'screen.js'))};`;
    const uniqueEntries = new Map<string, string>();
    const importLines = [screenRuntimeImport];
    if (!screens.allHaveEntries) {
      importLines.push(`import * as __bakeApp from '../${source}';`);
    }
    let idx = 0;
    for (const s of screens.entries) {
      if (s.entry && !uniqueEntries.has(s.entry)) {
        const varName = `__bakeScreenMod_${idx++}`;
        uniqueEntries.set(s.entry, varName);
        importLines.push(`import * as ${varName} from ${JSON.stringify(`../${s.entry}`)};`);
      }
    }
    entryImports = importLines.join('\n');
    const pickFn = react
      ? `const __bakePick = (mod, label) => { const c = mod.default ?? mod.App ?? Object.values(mod).find((v) => typeof v === 'function'); if (!c) throw new Error(label + ' must export a component'); return c; };`
      : `const __bakePick = (mod, label) => { const c = mod.App ?? mod.default ?? Object.values(mod).find((v) => typeof v === 'function'); if (!c) throw new Error(label + ' must export a component'); return c; };`;
    const mapEntries = screens.entries.map((s) => {
      const modRef = s.entry ? uniqueEntries.get(s.entry)! : '__bakeApp';
      const label = s.entry ?? source;
      return `  ${JSON.stringify(s.name)}: __bakePick(${modRef}, ${JSON.stringify(label)}),`;
    });
    pickComponent = [
      pickFn,
      `const __bakeScreenEntries = {\n${mapEntries.join('\n')}\n};`,
      `const __bakeActiveScreen = __bakeScreen();`,
      `const C = __bakeScreenEntries[__bakeActiveScreen] ?? __bakeScreenEntries[${JSON.stringify(screens.defaultScreen)}];`,
    ].join('\n');
  } else {
    const screenRuntimeImport = `import { __resolveRegisteredScreen as __bakeResolveRegisteredScreen } from ${JSON.stringify(join(here, 'screen.js'))};`;
    entryImports = [screenRuntimeImport, `import * as App from '../${source}';`].join('\n');
    const pick = react
      ? [
          `const __bakeExplicitApp = App.App ?? App.default;`,
          `const C = __bakeExplicitApp ?? __bakeResolveRegisteredScreen()?.Component;`,
          `if (!C) throw new Error('${source} must export a component (App or default) or call registerScreen(...)');`,
        ].join('\n')
      : [
          `const __bakeExplicitApp = App.App ?? App.default ?? Object.values(App).find((v) => typeof v === 'function');`,
          `const C = __bakeExplicitApp ?? __bakeResolveRegisteredScreen()?.Component;`,
          `if (!C) throw new Error('${source} must export a component (App or default) or call registerScreen(...)');`,
        ].join('\n');
    pickComponent = pick;
  }
  writeEntry(
    join(gen, 'native-entry.js'),
    [
      css,
      entryImports,
      `import { mount } from ${JSON.stringify(react ? '@bake-native/react/renderer' : octaneRenderer)};`,
      pickComponent,
      `mount(C);`,
    ].join('\n'),
  );
  // The web implementations of the app's modules (native/<name>/*.web.ts register themselves with
  // registerWebModule) load before the app.
  // Each one's spec glue (<Name>Spec.js) checks the arguments of its calls as the hosts do.
  const webModules = appModules(root).flatMap((m: any) => {
    if (m.kind === 'view') return [];
    const impls = m.files.filter((f: any) => f.role === 'impl' && f.platforms.includes('web'));
    const spec = m.files.find((f: any) => f.role === 'spec');
    const glue: string[] = [];
    if (impls.length && spec) {
      const parsed = parseModuleSpec(readFileSync(join(m.dir, spec.path), 'utf8'), `native/${m.name}/${spec.path}`);
      mkdirSync(join(gen, 'native/web'), { recursive: true });
      writeEntry(
        join(gen, `native/web/${parsed.name}Spec.js`),
        webSpec(parsed, { source: `native/${m.name}/${spec.path}` }),
      );
      glue.push(`import ${JSON.stringify(`./native/web/${parsed.name}Spec.js`)};`);
    }
    return [...glue, ...impls.map((f: any) => `import ${JSON.stringify(`../native/${m.name}/${f.path}`)};`)];
  });
  const webDirection = locales.length
    ? [
        `import { dir } from ${JSON.stringify(join(here, 'locale.js'))};`,
        `if (!document.documentElement.hasAttribute('dir')) document.documentElement.dir = dir();`,
      ]
    : [];
  writeEntry(
    join(gen, 'web-entry.js'),
    [
      css,
      ...webModules,
      entryImports,
      react
        ? `import { createElement } from 'react'; import { createRoot } from 'react-dom/client';`
        : `import { createRoot } from 'octane';`,
      pickComponent,
      ...webDirection,
      `const __bakeRoot = createRoot(document.getElementById('root'));`,
      react
        ? `const __bakeRender = () => __bakeRoot.render(createElement(C, globalThis.__bakeInitialProps || null));`
        : `const __bakeRender = () => __bakeRoot.render(C, globalThis.__bakeInitialProps || {});`,
      // bake dev: the dev client renders the app again once a render error has unmounted it and
      // new JavaScript ran (dev-web-client.ts). Set before the first render, which can throw too.
      `if (import.meta.hot) { window.__bakeRenderApp = __bakeRender; window.dispatchEvent(new Event('bake:render')); }`,
      `__bakeRender();`,
    ].join('\n'),
  );
  // The app icon as the page's favicon: next to index.html, so the bundler hashes and emits it.
  const favicon = join(gen, BUILD_FAVICON_FILE);
  if (webIcon) copyFileSync(webIcon, favicon);
  else rmSync(favicon, { force: true });
  writeEntry(
    join(gen, 'index.html'),
    withFavicon(
      `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="root"></div><script type="module" src="./web-entry.js"></script></body></html>
`,
      webIcon && './' + BUILD_FAVICON_FILE,
    ),
  );
  return gen;
}

/**
 * One round of `bake dev` for a native target: the app as hmr-runtime.js modules, built for
 * development (React Fast Refresh, Octane's HMR), with every check `bake build` runs.
 *
 * Without `prev`, or when the round changed what a patch cannot (a module outside the app's
 * sources, an asset, a font, what the bundle requires of the host), the result is a full bundle
 * directory (`kind: 'full'`: app.hbc, app.css, manifest.json, assets). Else it is what the running
 * app lacks: `kind: 'css'` when only app.css changed (hermesc does not run), or `kind: 'patch'`,
 * the bytecode of a script that defines the changed modules again and applies them.
 *
 * `opts` are a build's options (`out`: where this round writes); `pre` is the round's preflight,
 * run here when the caller has none. A failed round throws as a build does (`errors`: the findings).
 */
export async function buildNativeDev(
  opts: Record<string, any>,
  target: string,
  prev?: NativeDevState,
  pre?: Preflight,
): Promise<NativeDevResult> {
  if (!pre) {
    pre = await preflight({ ...opts, targets: [target] });
    if (!pre.report.ok)
      throw new Error((pre.report.targets[target]?.diagnostics ?? pre.report.diagnostics).join('\n') || 'build failed');
  }
  const hermesc = typeof opts.hermesc === 'string' && existsSync(opts.hermesc) ? resolve(opts.hermesc) : opts.hermesc;
  // The round's own options (out, hermesc) with what the preflight decided (the renderer, a
  // React app's baked first screen).
  const { renderer, bake, verifyAdoption, unbaked } = pre.opts;
  const round = { ...opts, renderer, bake, verifyAdoption, unbaked, hermesc, hmr: { prev } };
  // Build tools read the project from the working directory (Tailwind scans it for class names).
  const cwd = process.cwd();
  const moved = resolve(cwd) !== resolve(opts.root);
  if (moved) process.chdir(opts.root);
  try {
    return (await buildNative(round, pre.gen, target, pre.tools)) as NativeDevResult;
  } finally {
    if (moved) process.chdir(cwd);
  }
}

export function errorLines(e: any): string[] {
  const errs = e.errors?.length ? e.errors : [e];
  return errs.map((er: any) => {
    const loc = er.loc ?? er.location;
    const path = er.id ?? loc?.file ?? '';
    const file = path.startsWith('/') ? path.split('/').pop() : path; // project-relative paths stay whole
    const where = loc?.line ? `${file}:${loc.line}:${(loc.column ?? 0) + 1}: ` : file ? `${file}: ` : '';
    const msg = (er.message ?? er.text ?? String(er)).replace(/\u001b\[[0-9;]*m/g, '');
    return `${where}error: ${msg.split('\n').slice(0, 6).join('\n')}`;
  });
}

// ---------------------------------------------------------------- app packages

/**
 * `bake package ios` / `bake package android`: builds the app for the target (baked) and packs a
 * runtime-free brownfield Micro-Native feature package (`dist/ios-package/<Product>.xcframework`
 * or `dist/android-package/<name>.aar`) plus `BakeNativePackage.json`. The host links the shared
 * BakeNative runtime once and embeds any number of feature packages alongside it.
 */
export async function packageCommand(opts: Record<string, any>): Promise<void> {
  for (const t of opts.targets)
    if (!PACKAGED_TARGETS.includes(t))
      throw new Error(`bake package: target ${t} is not packaged (${PACKAGED_TARGETS.join(', ')})`);
  const packages = Object.fromEntries(
    opts.targets.map((target: string) => [
      target,
      resolveAppPackageConfig(
        opts.root,
        unavailableModules(
          appModules(opts.root).filter((m) => m.kind !== 'view'),
          target,
          readLock(opts.root).modules,
        ),
        { appId: opts.appIds?.(target) ?? opts.defaultAppId, name: opts.name },
      ),
    ]),
  );
  const ui = reporter(opts.json);
  ui.title('BakeNative v' + RUNTIME_VERSION, opts.command + ' · ' + opts.targets.join(', '));
  const report = await ui.task('Preparing project', (update) => buildTargets(opts, update));
  if (report.ok) {
    try {
      report.appPackages = await writeAppPackages(opts, packages, report);
    } catch (e: any) {
      report.ok = false;
      report.diagnostics.push(`package: ${e.message}`);
    }
  }
  printReport(report, ui, opts.json);
  process.exitCode = report.ok ? 0 : 1;
}

// ---------------------------------------------------------------- main

export async function buildCommand(opts: Record<string, any>): Promise<BuildReport> {
  const ui = reporter(opts.json);
  ui.title('BakeNative v' + RUNTIME_VERSION, opts.command + ' · ' + opts.targets.join(', '));
  const report = await ui.task('Preparing project', (update) => buildTargets(opts, update));
  const packaged: Record<string, any> = {};
  const xcTargets = opts.xcframework ? opts.targets.filter((t: string) => t === 'ios') : [];
  if (opts.xcframework && !xcTargets.length)
    report.diagnostics.push('bake package spm: only the ios target is packaged');
  if (xcTargets.length && report.ok) {
    try {
      const runtime = opts.embedRuntime ? '' : await applePackageRuntime(opts);
      for (const t of xcTargets) packaged[t] = await packageXCFramework(opts, t, runtime);
    } catch (e: any) {
      report.ok = false;
      report.diagnostics.push(`spm: ${e.message}`);
    }
  }
  report.packages = packaged;
  if (opts.packageStandalone && report.ok) {
    try {
      const product = await ui.task('Building standalone app · ' + opts.targets[0], async () =>
        opts.packageStandalone(report.targets[opts.targets[0]].artifacts, report.targets[opts.targets[0]].intlUses),
      );
      if (typeof product === 'string') {
        report.standalone = product;
      } else {
        report.standalone = product.output;
        if (product.mode) report.standaloneMode = product.mode;
        if (product.installer) report.standaloneInstaller = product.installer;
        if (product.installers?.length) report.standaloneInstallers = product.installers;
        if (product.updateManifest) report.standaloneUpdateManifest = product.updateManifest;
      }
    } catch (e: any) {
      report.ok = false;
      report.diagnostics.push(`standalone: ${e.message}`);
    }
  }

  printReport(report, ui, opts.json);
  process.exitCode = report.ok ? 0 : 1;
  return report;
}

/** What `preflight` settled for a build of `opts`: when `report.ok`, the tools and the generated entries. */
export interface Preflight {
  report: BuildReport;
  opts: Record<string, any>;
  tools: BuildTools;
  gen: string;
}

/**
 * Everything a build decides before it bundles a target: the renderer and the app's build tools,
 * the generated entries (.bake), the version table, and the AOT fast-path check. A failure is in
 * `report` (ok: false, one result per target); `bake dev` runs it before each round.
 */
export async function preflight(opts: Record<string, any>, cached?: Preflight | null): Promise<Preflight> {
  const changedFiles: string[] | undefined = Array.isArray(opts.changedFiles) ? opts.changedFiles : undefined;
  const canReuseTools = Boolean(
    opts.command === 'dev' &&
    cached &&
    cached.report.ok &&
    cached.opts.root === opts.root &&
    !opts.structural &&
    changedFiles &&
    changedFiles.length > 0 &&
    changedFiles.every(
      (f) =>
        !/^(?:package\.json|bake\.config\.|bake-modules\.json|native\/)/.test(f.replaceAll('\\', '/')) &&
        !/\.(?:ttf|otf|woff2?)$/i.test(f),
    ),
  );
  if (canReuseTools && cached) {
    const renderer = cached.opts.renderer;
    const hasTsrxChange = renderer === 'octane' && changedFiles!.some((f) => f.endsWith('.tsrx'));
    if (!hasTsrxChange) {
      return {
        report: { ok: true, targets: {}, diagnostics: [], compiled: '', compileMs: 0 },
        opts: {
          ...opts,
          renderer,
          bake: cached.opts.bake,
          strictPreview: cached.opts.strictPreview,
          verifyAdoption: cached.opts.verifyAdoption,
        },
        tools: cached.tools,
        gen: cached.gen,
      };
    }
  }
  let tools!: BuildTools, gen!: string;
  const report: BuildReport = { ok: true, targets: {}, diagnostics: [], compiled: '', compileMs: 0 };
  const failed = (): Preflight => ({ report, opts, tools, gen });

  // The version table (compat.json): refuse a toolchain this release does not build for (an
  // hermesc of another Hermes, another octane, a mixed install) before writing any bundle.
  try {
    if (canReuseTools && cached) {
      opts = {
        ...opts,
        renderer: cached.opts.renderer,
        bake: cached.opts.bake,
        strictPreview: cached.opts.strictPreview,
        verifyAdoption: cached.opts.verifyAdoption,
      };
      tools = cached.tools;
      gen = cached.gen;
    } else {
      const renderer = selectRenderer(opts.root, opts.renderer, opts.screens);
      opts = { ...opts, renderer };
      tools = await loadBuildTools(opts.root, renderer, opts.vite);
      gen = prepare(
        opts.root,
        opts.styles,
        opts.locales,
        renderer,
        opts.fontSettings,
        tools.adapterStyles,
        opts.screens,
        opts.webIcon,
      );
      const nativeTargets = opts.targets.some((t: string) => t !== 'web');
      if (renderer === 'react' && nativeTargets) {
        if (opts.unbaked)
          throw new Error(
            'bake: false is unsupported for a native React screen. Render a deterministic default or pending screen, then load the runtime value in an effect.',
          );
        opts = { ...opts, bake: true, strictPreview: true, verifyAdoption: !opts.checkOnly };
      }
      if (nativeTargets && opts.command !== 'dev') {
        const pkg = join(opts.root, 'package.json');
        const strong =
          opts.compiler?.strong === true ||
          (existsSync(pkg) && JSON.parse(readFileSync(pkg, 'utf8')).octane?.strong === true);
        if (strong && opts.unbaked)
          throw new Error(
            'bake: false conflicts with app-wide Octane Strong mode: a native Strong build requires a verified first screen. Give the root an initial value or a pending screen.',
          );
        if (strong) opts = { ...opts, bake: true, strictPreview: true, verifyAdoption: !opts.checkOnly };
      }
      const native = opts.hermesc && nativeTargets;
      assertCompatible({
        packageVersion: RUNTIME_VERSION,
        ...(opts.renderer === 'octane' && { octane: tools.version }),
        hostProtocol: COMPAT.hostProtocol,
        ...(native
          ? {
              hermesc: {
                path: opts.hermesc,
                bytecode: hermescBytecode(opts.hermesc),
                package: hermescPackage(opts.hermesc),
              },
            }
          : {}),
      });
    }
    // Signal Engine bakes the binary `frame.baked` in-process.
  } catch (e: any) {
    report.ok = false;
    for (const target of opts.targets) report.targets[target] = { ok: false, ms: 0, diagnostics: errorLines(e) };
    return failed();
  }

  // AOT fast-path check. Strict by default (fail closed): findings are errors and fail the build
  // before any target is written, and a checker failure fails it too. Only an explicit opt-out
  // (--no-strict-aot, or "bakenative": { "strictAot": false }) makes findings warnings (a checker
  // failure then never fails the build); --no-aot-check skips the check and needs that opt-out.
  const compiler = tools.compiler;
  if (compiler?.checkProject) {
    const { strict, off } = compiler.resolveStrictAot(opts.root, opts.strictAot);
    if (strict && !opts.aotCheck) {
      report.ok = false;
      const why =
        opts.strictAot === true
          ? '--strict-aot'
          : compiler.strictAotConfig(opts.root) === true
            ? '"bakenative": { "strictAot": true } in package.json'
            : 'the default';
      for (const target of opts.targets)
        report.targets[target] = {
          ok: false,
          ms: 0,
          diagnostics: [
            `--no-aot-check skips the AOT fast-path check, which strict AOT (${why}) needs; turn strict off too: --no-strict-aot or "bakenative": { "strictAot": false } in package.json`,
          ],
        };
      return failed();
    }
    if (opts.aotCheck) {
      try {
        const result = compiler.checkProject(opts.root, { strict, off });
        report.aot = compiler.jsonReport(result);
        report.aotText = compiler.formatReport(result, opts.root, {
          color: !opts.json && terminalColor(report.aot?.errors ? process.stderr : process.stdout),
        });
      } catch (e: any) {
        if (strict) {
          report.ok = false;
          for (const target of opts.targets)
            report.targets[target] = {
              ok: false,
              ms: 0,
              diagnostics: [`strict AOT: the check failed: ${e.message}`, compiler.strictOptOut()],
            };
          return failed();
        }
        report.diagnostics.push(`aot check: ${e.message}`);
      }
      if (strict && report.aot?.errors) {
        report.ok = false;
        const n = report.aot.errors;
        const where =
          report.aot.findings
            .slice(0, 3)
            .map((f: any) => `${f.file}:${f.line}:${f.column} ${f.rule} (rule ${f.ruleNumber})`)
            .join(', ') + (n > 3 ? ', …' : '');
        for (const target of opts.targets)
          report.targets[target] = {
            ok: false,
            ms: 0,
            diagnostics: [
              `strict AOT: ${n} AOT fast-path ${n === 1 ? 'error' : 'errors'} (${where}); not built`,
              compiler.strictOptOut(),
            ],
          };
        return failed();
      }
    }
  }

  // Universal compile of App.tsrx alone, for diagnostics / the inspector.
  if (opts.renderer === 'octane') {
    const defaultScreenEntry = opts.screens?.entries?.find(
      (s: any) => s.name === opts.screens.defaultScreen && s.entry?.endsWith('.tsrx'),
    )?.entry;
    const file = join(opts.root, defaultScreenEntry ?? 'src/App.tsrx');
    if (existsSync(file))
      try {
        const t0 = performance.now();
        const source = readFileSync(file, 'utf8');
        const res = tools.compile!(compiler?.lowerViews?.(source, file, 'native')?.code ?? source, file, {
          mode: 'client',
          hmr: false,
          renderer: { id: 'native', ...NATIVE_RENDERER },
        });
        report.compileMs = performance.now() - t0;
        report.compiled = res.code;
        for (const d of res.diagnostics ?? [])
          report.diagnostics.push(`${basename(file)}: ${d.severity ?? 'warning'}: ${d.message}`);
      } catch (e: any) {
        report.diagnostics.push(...errorLines(e));
      }
  }
  return { report, opts, tools, gen };
}

/** A target's result for the error `e` its build threw: the lines to print, and the findings by rule & category. */
export function failureResult(e: any, ms: number): TargetResult {
  const errors = (e.errors ?? [])
    .filter((x: any) => x.rule)
    .map((x: any) => ({
      id: x.rule,
      ...(x.category ? { category: x.category } : {}),
      ...(x.severity ? { severity: x.severity } : {}),
      ...(x.docs ? { docs: x.docs } : {}),
      ...(x.subject !== undefined ? { subject: x.subject } : {}),
      ...(x.importedVia ? { importedVia: x.importedVia } : {}),
      file: x.loc?.file,
      line: x.loc?.line,
      column: (x.loc?.column ?? 0) + 1,
      message: x.message,
    }));
  const byCategory: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  for (const item of errors) {
    if (item.category) byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
    byRule[item.id] = (byRule[item.id] ?? 0) + 1;
  }
  return {
    ok: false,
    ms,
    diagnostics: errorLines(e),
    errors,
    ...(errors.length ? { summary: { total: errors.length, byCategory, byRule } } : {}),
  };
}

/** Builds every target of `opts`; returns the report (ok, per-target results, diagnostics). */
export async function buildTargets(
  input: Record<string, any>,
  update?: (message: string) => void,
): Promise<BuildReport> {
  const { report, opts, tools, gen } = await preflight(input);
  if (!report.ok) return report;

  update?.((opts.checkOnly ? 'Checking ' : 'Bundling ') + opts.targets.join(', '));
  // The previous release stays usable until every requested target and locale has passed.
  let stage: string | undefined;
  if (opts.verifyAdoption) {
    mkdirSync(opts.out, { recursive: true });
    stage = mkdtempSync(join(opts.out, '.bake-build-'));
  }
  // Build tools read the project from the working directory (Tailwind scans it for class names),
  // so a build started somewhere else (--root) bundles in the app's.
  const cwd = process.cwd();
  const hermesc = typeof opts.hermesc === 'string' && existsSync(opts.hermesc) ? resolve(opts.hermesc) : opts.hermesc;
  const buildOpts: Record<string, any> = stage
    ? { ...opts, hermesc, out: stage, pendingRegistration: [] }
    : { ...opts, hermesc };
  try {
    process.chdir(opts.root);
    await Promise.all(
      opts.targets.map(async (target: string) => {
        const t0 = performance.now();
        try {
          const r =
            target === 'web' ? await buildWeb(buildOpts, gen, tools) : await buildNative(buildOpts, gen, target, tools);
          report.targets[target] = { ok: true, ms: performance.now() - t0, ...r };
        } catch (e: any) {
          report.ok = false;
          const failed = failureResult(e, performance.now() - t0);
          const diagnostics = failed.diagnostics!;
          // A staged build is discarded as a whole below. Clean up an in-place failed bake here.
          if (!stage && target !== 'web' && opts.bake && !opts.checkOnly) {
            try {
              rmSync(join(opts.out, target), { recursive: true, force: true });
              rmSync(join(opts.out, 'symbols', target), { recursive: true, force: true });
            } catch (cleanup: any) {
              diagnostics.push(`could not remove the failed ${target} bundle: ${cleanup.message}`);
            }
          }
          report.targets[target] = failed;
        }
      }),
    ).finally(() => process.chdir(cwd));
    if (stage && report.ok) {
      for (const write of buildOpts.pendingRegistration) write();
      for (const target of opts.targets) {
        const r = report.targets[target];
        const dest = join(opts.out, target);
        const old = join(stage, target + '.previous');
        if (existsSync(dest)) renameSync(dest, old);
        try {
          renameSync(r.dir!, dest);
        } catch (e) {
          if (existsSync(old) && !existsSync(dest)) renameSync(old, dest);
          throw e;
        }
        if (r.artifacts) for (const file of Object.keys(r.artifacts)) r.artifacts[file] = resolve(dest, file);
        if (r.entry) r.entry = join(dest, relative(r.dir!, r.entry));
        r.dir = dest;
        const symbolsDest = join(opts.out, 'symbols', target);
        if (r.symbols && existsSync(r.symbols)) {
          mkdirSync(join(opts.out, 'symbols'), { recursive: true });
          const oldSymbols = join(stage, `symbols-${target}.previous`);
          if (existsSync(symbolsDest)) renameSync(symbolsDest, oldSymbols);
          try {
            renameSync(r.symbols, symbolsDest);
          } catch (e) {
            if (existsSync(oldSymbols) && !existsSync(symbolsDest)) renameSync(oldSymbols, symbolsDest);
            throw e;
          }
          r.symbols = symbolsDest;
        } else if (target !== 'web') {
          rmSync(symbolsDest, { recursive: true, force: true });
        }
      }
    } else if (stage) {
      for (const [target, r] of Object.entries(report.targets)) {
        if (r.ok)
          report.targets[target] = {
            ok: false,
            ms: r.ms,
            diagnostics: ['Bundle withheld because another requested target failed.'],
          };
      }
    }
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
  }

  return report;
}

/**
 * bake check [--target ...] [--root .] [--json]: the fail-closed checks of bake build (the AOT fast
 * path, then per target the system modules, markup, globals, UI scope, images, fonts and
 * CSS) for every target the app declares in bake.config.ts (every target without one), without
 * hermesc, a bake or anything in dist/: the web bundle goes to a temporary directory, native
 * targets stop after their checks.
 */
export async function checkCommand({
  root,
  locales,
  targets,
  styles = [],
  json,
  strictAot,
  androidMinSdk,
  iosMinimumOSVersion,
  permissions,
  renderer,
  screens,
  compiler,
  vite,
  fontSettings,
  direct,
  css,
  notices,
  unbaked,
  prefetch,
  prefetchTokenRefresh,
  resumable,
  resumableWake,
  config,
  from,
  verbose = false,
  typecheck = false,
}: Record<string, any>): Promise<void> {
  const out = mkdtempSync(join(tmpdir(), 'bake-check-'));
  try {
    const ui = reporter(json);
    const heading = `bake check  ${targets.join(', ')}  (${from})`;
    ui.title('BakeNative v' + RUNTIME_VERSION, heading);
    const report = await ui.task('Preparing project', (update) =>
      buildTargets(
        {
          root,
          locales,
          out,
          targets,
          styles,
          json,
          strictAot,
          androidMinSdk,
          iosMinimumOSVersion,
          permissions,
          renderer,
          screens,
          compiler,
          vite,
          fontSettings,
          direct,
          css,
          notices,
          unbaked,
          prefetch,
          prefetchTokenRefresh,
          resumable,
          resumableWake,
          aotCheck: true,
          checkOnly: true,
          hermesc: null,
          hermescFlags: '',
          bake: true,
          viewport: '800x600',
        },
        update,
      ),
    );
    report.config = config;
    if (typecheck) {
      const tc = runAppTypecheck(root);
      report.typecheck = tc;
      if (!tc.ok) report.ok = false;
    }
    // Nothing was written: no output directory to report (the web build's was temporary).
    for (const r of Object.values(report.targets))
      if (r.ok) {
        delete r.dir;
        delete r.entry;
        r.checked = true;
      }
    printReport(report, ui, json, heading, { root, verbose });
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** bake check --aot [--root .] [--json] [--strict-aot | --no-strict-aot] [--direct]: the AOT fast-path check
 *  alone (strict by default: exit 1 when it finds something; never with strict off). `--direct`
 *  adds the direct updates report (direct-report.ts), which never fails. */
export async function aotCommand({
  root,
  json,
  strictAot,
  renderer,
  screens,
  direct = false,
}: Record<string, any>): Promise<void> {
  if (!existsSync(root)) throw new Error(`Project directory not found: ${root}`);
  if (selectRenderer(root, renderer, screens) === 'react') {
    const message = 'The template AOT report applies to Octane .tsrx. Run bake check or bake build for React .tsx.';
    if (json)
      process.stdout.write(
        JSON.stringify({ ok: true, skipped: true, renderer: 'react', diagnostics: [message] }) + '\n',
      );
    else console.log(message);
    return;
  }
  const compiler = await loadRendererCompiler(root, 'octane');
  const mode = compiler.resolveStrictAot(root, strictAot);
  let result;
  try {
    result = compiler.checkProject(root, mode);
  } catch (e: any) {
    const msg = mode.strict ? `strict AOT: the check failed: ${e.message}` : `aot check: ${e.message}`;
    if (json) {
      process.stdout.write(
        JSON.stringify({
          ok: !mode.strict,
          strict: mode.strict,
          diagnostics: [msg, ...(mode.strict ? [compiler.strictOptOut()] : [])],
        }) + '\n',
      );
    } else {
      (mode.strict ? console.error : console.log)(mode.strict ? `${msg}\n${compiler.strictOptOut()}` : msg);
    }
    if (mode.strict) process.exitCode = 1;
    return;
  }
  const report = direct ? (await import('@bake-native/compiler')).directReport(root) : null;
  const failed = result.strict && result.findings.length > 0;
  if (json)
    process.stdout.write(
      JSON.stringify(report ? { ...compiler.jsonReport(result), direct: report } : compiler.jsonReport(result)) + '\n',
    );
  else {
    const say = failed ? console.error : console.log;
    say(compiler.formatReport(result, root, { color: terminalColor(failed ? process.stderr : process.stdout) }));
    if (report) console.log('\n' + (await import('@bake-native/compiler')).formatDirectReport(report));
  }
  if (failed) process.exitCode = 1;
}
