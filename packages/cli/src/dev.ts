// bake dev --target web,windows,mac,ios,android [--root .]: watch the app's sources, rebuild on
// every saved change, then update what runs it. Each round prints save → screen in milliseconds.
//
//   web       the app's bundler runs as a dev server (HMR) behind bake's own HTTP server. A saved
//             change is checked first (every module of the page is transformed, and the fail-closed
//             findings of `bake build` apply); only a round that passes reaches the page, as a hot
//             update: React Fast Refresh and Octane's HMR keep component state. A new or deleted
//             file reloads the page. The page reports back once it has drawn.
//   windows   the host exe (--host, $BAKE_WINDOWS_HOST; in a checkout the staged examples/windows
//             app or the one cargo built; else bakenative-app.exe of the installed
//             @bake-native/toolchain-win32-x64) is started with BAKE_BUNDLE pointing at the new bundle and
//             `--launch-report`.
//   mac       the host binary (--host, $BAKE_MAC_HOST, or examples/mac's debug build) is started
//             with BAKE_BUNDLE=<build dir>.
//   ios       a booted simulator (--udid, else the only booted one): the host app (--bundle-id,
//             installed from --ios-host when given) is launched with `simctl launch
//             --terminate-running-process` and SIMCTL_CHILD_BAKE_BUNDLE=<build dir> (the simulator
//             reads the Mac's files, so nothing is copied). On a physical device, `bake run`
//             copies each full build into the debug app's container and relaunches it.
//   android   a device or emulator (--serial, $ANDROID_SERIAL, else the only one adb lists): the
//             build is pushed (adb push, then run-as into the app's files) and the Activity is
//             started with `am start -S --es bake_bundle <dir>`.
//
// A native host is also given the address of bake dev's control server (--dev-server,
// $BAKE_DEV_SERVER; src/dev-protocol.ts). A host that connects takes a saved change in the running
// app: a changed stylesheet alone (level 0), the changed modules as a Hermes bytecode patch that
// hmr-runtime.js applies (level 1: the components of those modules, state kept; level 2: the whole
// tree rendered again), or the new bundle loaded in the same window (level 3: a change a patch
// cannot make, or a patch the app could not take). A host that never connects (an older binary) is
// started again on every build, as before.
//
// mac, ios and android hosts opt in with BakeNativeDev (Swift: BakeNativeDev.bundle / report, Kotlin:
// BakeNativeDev.bundle / lifecycle, debug builds only) and report `bake-dev shown <phase> <ms> <dir>` on
// stderr or logcat once the new bundle's first JS commit is on screen; save → screen ends there.
// The line names the build directory, so a host that ignored it never counts as shown.
//
// A build that fails (fail-closed findings, compile errors, hermesc) leaves the running app alone
// and prints the errors; the next good build updates it. Changes within --debounce ms make one
// build, and a change during a build starts one more build after it. Each full native build writes
// a new directory under .bake/dev, so a running app never sees its files deleted.
//
// `--once` builds each native target as `bake build` does (no HMR modules), launches, and exits.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Readable } from 'node:stream';
import { devReporter } from './dev-report.ts';
import { cliRoot, coreRoot } from './package-root.ts';
import { promisify } from 'node:util';
import type { DevOptions } from '../cli/dev.js';
import {
  type BuildFinding,
  buildNativeDev,
  buildTargets,
  defines,
  errorLines,
  failClosed,
  failureResult,
  type NativeDevResult,
  type NativeDevState,
  type Preflight,
  preflight,
  throwErrors,
  webModuleFindings,
  webPlugins,
} from './build.ts';
import { adbDevices, pickAndroid, pickSimulator } from './devices.ts';
import { pruneDevBuilds } from './dev-builds.ts';
import { iosDeviceReload, pushAndroidDevBundle } from './mobile-dev.ts';
import { androidLauncher, androidTool } from './mobile-android.ts';
import { type DevControlServer, devControlServer } from './dev-protocol.ts';
import {
  buildErrorPayload,
  type DevErrorPayload,
  DevSourceMapIndex,
  formatErrorForAgent,
  formatSymbolicatedError,
  symbolicateError,
  type WebFrameResolver,
} from './dev-symbolicate.ts';
import {
  createNativeCdpBridge,
  DEV_EVENT_PREFIX,
  type NativeCdpBridge,
  parseNativeDevEvent,
} from './dev-native-bridge.ts';
import { createWebDevClientSource } from './dev-web-client.ts';
import { renderWebWaitingPage } from './dev-web-waiting.ts';
import {
  formatShortcutsHelp,
  formatShortcutsHint,
  type ShortcutController,
  startDevShortcuts,
} from './dev-shortcuts.ts';
import { createDevToolsServer, type DevToolsServer } from './devtools/cdp-server.ts';
import { launchChromeDevTools, openDefaultBrowser } from './devtools/chrome-launcher.ts';
import { copyTextToClipboard } from './devtools/clipboard.ts';
import { openFileInEditor } from './devtools/open-editor.ts';
import { isAllowedDevToolsOrigin } from './devtools/ws-server.ts';
import { decodeMappings, lineStartsOf, originalPosition } from './fail-closed.ts';
import { packagedTool } from './compat.js';
import { repo } from './toolchain.js';

interface DevTiming {
  build: number;
  saveAt: number;
  reason: string;
  buildMs: number;
}

interface PendingChange {
  at: number;
  reason: string;
  files: string[];
  /** A file was added or deleted: the module graph changed in a way a hot update does not follow. */
  structural: boolean;
}

/** One target's result in a round's `build` event. */
interface RoundResult {
  ok: boolean;
  ms: number;
  diagnostics?: string[];
  warnings?: string[];
  errors?: any[];
  dir?: string;
  [key: string]: any;
}

/** What starts and restarts a native app (one per native target). */
interface DevRunner {
  /** Starts the app on the build in `dir`, replacing the one that runs. True once its first screen is shown. */
  load(dir: string, timing: DevTiming): Promise<boolean>;
  /** The directory a connected host reads the build in `dir` from (android: a copy on the device). */
  place?(dir: string, timing: DevTiming): Promise<string | null>;
  /** A connected host said the build it was started with is on screen. */
  shown?(build: number, phase: string, ms: number): void;
  close(): Promise<void>;
}

type EmitFn = (event: Record<string, any>) => void;

interface ShownWatch {
  promise: Promise<boolean>;
  readonly done: boolean;
  cancel(): void;
  line(text: string): boolean;
  /** The host's own `shown` over the control connection. */
  shown(build: number, phase: string, ms: number): void;
}

interface ShownWatchExtra {
  deviceDir?: string;
  restart?: string;
  event?: Record<string, any>;
}

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.bake', '.git']);
const NATIVE_SOURCES = new Set(['.swift', '.m', '.mm', '.h', '.kt', '.java', '.rs', '.c', '.cc', '.cpp']);

/** Whether a changed path (relative to the root) can change the bundle. */
export function watchedChange(rel?: string | null): boolean {
  if (!rel) return false;
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => IGNORED_DIRS.has(p) || p.startsWith('.'))) return false;
  const name = parts[parts.length - 1];
  return !(name.endsWith('~') || name.endsWith('.swp') || name.endsWith('.tmp'));
}

/** The files under `root` a change of which counts (watchedChange), relative, with `/`. */
function watchedFiles(root: string): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string, rel: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (!watchedChange(path)) continue;
      if (e.isDirectory()) walk(join(dir, e.name), path);
      else out.add(path);
    }
  };
  walk(root, '');
  return out;
}

export async function devCommand(opts: DevOptions): Promise<void> {
  const emit = devReporter(opts.json);
  const targets = opts.targets;
  const natives = targets.filter((t) => t !== 'web');
  emit({ event: 'ready', targets, root: opts.root });
  rmSync(opts.out, { recursive: true, force: true });
  mkdirSync(opts.out, { recursive: true });
  // Build tools read the project from the working directory (Tailwind scans it for class names),
  // and the dev server transforms a module whenever the page asks for one: the session runs in the
  // app's directory. Every path in `opts` is absolute.
  process.chdir(opts.root);
  // The bundler reads NODE_ENV when a build starts. A watching session builds for development on
  // every target. `--once` builds its native targets as `bake build` does: the web target's dev
  // server is made first, then the variable is what it was for the rest.
  const nodeEnv = process.env.NODE_ENV;
  const restoreNodeEnv = () => {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  };
  process.env.NODE_ENV = 'development';

  const runners: Record<string, DevRunner> = {};
  const sessions: Record<string, NativeSession> = {};
  let web: WebRunner | null = null;
  let control: DevControlServer | null = null;
  let devtools: DevToolsServer | null = null;
  let shortcuts: ShortcutController | null = null;
  let devtoolsAutoOpened = false;
  let lastErrorPayload: DevErrorPayload | null = null;
  const lastErrorFile = join(opts.root, '.bake', 'last-error.md');

  const recordLastError = (payload: DevErrorPayload) => {
    lastErrorPayload = payload;
    try {
      mkdirSync(dirname(lastErrorFile), { recursive: true });
      writeFileSync(lastErrorFile, (payload.agentPrompt ?? formatErrorForAgent(payload)) + '\n', 'utf8');
    } catch {}
  };

  const clearLastError = () => {
    lastErrorPayload = null;
    devtools?.clearLastError();
    try {
      rmSync(lastErrorFile, { force: true });
    } catch {}
  };

  const copyErrorPromptForAgent = (explicitText?: string) => {
    const text =
      explicitText || lastErrorPayload?.agentPrompt || (lastErrorPayload ? formatErrorForAgent(lastErrorPayload) : '');
    if (!text) {
      emit({ event: 'notice', message: 'ai       no active error to copy' });
      return;
    }
    const res = copyTextToClipboard(text);
    if (res.ok) {
      emit({
        event: 'notice',
        message: 'ai       copied error prompt to clipboard (also saved at .bake/last-error.md)',
      });
    } else {
      emit({
        event: 'notice',
        message: `ai       clipboard unavailable (${res.reason ?? 'unknown'}); prompt saved at .bake/last-error.md`,
      });
    }
  };

  const shouldAutoOpenDevTools = () =>
    Boolean(opts.openDevtools && devtools && !opts.once && !opts.json && !process.env.CI);

  const openDevToolsForUser = (kind: 'chrome' | 'rozenite' = 'chrome') => {
    if (!devtools) {
      emit({ event: 'notice', message: 'devtools is disabled (--no-devtools)' });
      return;
    }
    if (kind === 'rozenite') {
      const url = devtools.rozeniteAppUrl();
      const res = launchChromeDevTools({ url, mode: 'devtools-app' });
      emit({
        event: 'notice',
        message: res.launched ? `rozenite opening ${url}` : `rozenite ${url}${res.reason ? ` (${res.reason})` : ''}`,
      });
      return;
    }
    // Web-only: open the web app directly in Chrome with DevTools open alongside it.
    if (web && natives.length === 0) {
      const res = launchChromeDevTools({ url: web.url, mode: 'web-with-devtools' });
      emit({
        event: 'notice',
        message: res.launched
          ? `devtools opening Chrome DevTools for ${web.url}`
          : `devtools ${devtools.devtoolsFrontendUrl()}${res.reason ? ` (${res.reason})` : ''}`,
      });
      return;
    }
    // Native / multi-target: open Rozenite DevTools UI if Rozenite plugins are installed,
    // or Chrome DevTools inspector directly (with fallback to Rozenite DevTools hub).
    if (devtools.rozenite.plugins.length > 0) {
      const url = devtools.rozeniteAppUrl();
      const res = launchChromeDevTools({ url, mode: 'devtools-app' });
      emit({
        event: 'notice',
        message: res.launched
          ? `devtools opening Chrome DevTools + Rozenite (${url})`
          : `devtools ${url}${res.reason ? ` (${res.reason})` : ''}`,
      });
      return;
    }
    const cdpUrl = devtools.devtoolsFrontendUrl();
    const res = launchChromeDevTools({ url: cdpUrl, mode: 'devtools-protocol' });
    if (res.launched) {
      emit({ event: 'notice', message: `devtools opening Chrome DevTools (${cdpUrl})` });
    } else {
      const hubUrl = devtools.rozeniteAppUrl();
      const fallback = launchChromeDevTools({ url: hubUrl, mode: 'devtools-app' });
      emit({
        event: 'notice',
        message: fallback.launched
          ? `devtools opening DevTools hub (${hubUrl})`
          : `devtools ${hubUrl} · Chrome DevTools: ${cdpUrl}`,
      });
    }
  };

  let triggerManualReload = () => {};

  const closeAll = async () => {
    shortcuts?.dispose();
    shortcuts = null;
    for (const s of Object.values(sessions)) s.dispose();
    await Promise.allSettled([
      web?.close(),
      ...Object.values(runners).map((runner) => runner.close()),
      devtools?.close(),
    ]);
    await control?.close();
  };
  try {
    if (opts.devtoolsEnabled !== false && !opts.once) {
      devtools = await createDevToolsServer({
        projectRoot: opts.root,
        port: opts.devtoolsPort,
        portExplicit: opts.devtoolsPortExplicit,
        rozenite: opts.rozenite,
        onReloadRequest: () => triggerManualReload(),
      });
    }
    if (targets.includes('web')) web = await webRunner(opts, emit, devtools, (payload) => recordLastError(payload));
    // The control server of the native hosts: one for the session, each host says which it is.
    if (natives.length && !opts.once && !opts.iosDevice)
      control = await devControlServer({
        connected(host) {
          sessions[host.platform]?.hello(host.build);
          emit({
            event: 'notice',
            message: `${host.platform.padEnd(8)} connected (build ${host.build}): saved changes update the running app`,
          });
        },
        frame(host, header) {
          if (header.type === 'console') {
            const rawText = String(header.text ?? '');
            if (sessions[host.platform]?.handleBridgeLine(rawText, 'host')) return;
            if (header.level === 'error' && rawText.startsWith('Uncaught ')) {
              sessions[host.platform]?.handleUncaughtConsoleError(rawText);
            }
            const level = header.level === 'warn' || header.level === 'error' ? `${header.level}: ` : '';
            sessions[host.platform]?.log(level + rawText, 'host');
          } else if (header.type === 'shown')
            runners[host.platform]?.shown?.(Number(header.build), String(header.phase ?? ''), Number(header.ms ?? 0));
        },
      });
    const address = control?.address;
    for (const target of ['windows', 'mac'] as const)
      if (targets.includes(target))
        runners[target] = desktopRunner(target, opts, emit, address, (l) => {
          if (!sessions[target].handleBridgeLine(l, 'output')) sessions[target].log(l);
        });
    if (targets.includes('ios')) runners.ios = await iosRunner(opts, emit, address);
    if (targets.includes('android')) runners.android = await androidRunner(opts, emit, control?.port);
    for (const t of natives) {
      sessions[t] = nativeSession(t, runners[t], control, emit, {
        root: opts.root,
        devtools,
        onReloadRequest: () => triggerManualReload(),
        onError: (payload) => recordLastError(payload),
        onClearError: () => clearLastError(),
        onCopyForAgent: (text) => copyErrorPromptForAgent(text),
      });
    }
    // Emit after targets are registered so cdpUrl/devtoolsFrontendUrl point to the active target.
    if (devtools) {
      emit({
        event: 'devtools',
        url: devtools.baseUrl,
        rozeniteUrl: devtools.rozeniteUrl,
        cdpUrl: devtools.wsDebuggerUrl(),
        devtoolsFrontendUrl: devtools.devtoolsFrontendUrl(),
        port: devtools.port,
        plugins: devtools.rozenite.plugins.map((p) => p.name),
      });
    }
  } catch (error) {
    await closeAll();
    throw error;
  }

  let build = 0;
  let pending: PendingChange | null = null;
  let building = false;
  let reloadRequested = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cachedPreflight: Preflight | null = null;
  const settled: Promise<boolean>[] = []; // --once: promises of the first screens

  async function round(change: PendingChange): Promise<boolean> {
    const n = ++build;
    const out = join(opts.out, String(n));
    const t0 = performance.now();
    const roundOpts = {
      ...opts,
      out,
      bake: false,
      viewport: opts.viewport ?? '800x600',
      json: true,
      changedFiles: change.files,
      structural: change.structural,
    };
    const summary: Record<string, RoundResult> = {};
    const diagnostics: string[] = [];
    /** What shows each target's good result, once the round's `build` event is out: `shown`
     *  settles when it is on screen, `given` when the running page or app has it. */
    const show: Record<string, (timing: DevTiming) => { shown: Promise<boolean>; given: Promise<unknown> }> = {};
    // The targets this round builds one by one: the web target (its dev server), and the native
    // targets of a watching session (HMR modules).
    const stepped = opts.once ? targets.filter((t) => t === 'web') : targets;
    let aot: any;
    let aotText: string | undefined;
    if (stepped.length) {
      const pre = await preflight({ ...roundOpts, targets: stepped }, cachedPreflight);
      if (pre.report.ok) cachedPreflight = pre;
      diagnostics.push(...pre.report.diagnostics);
      if (pre.report.aot?.warnings) {
        aot = pre.report.aot;
        aotText = pre.report.aotText;
      }
      if (!pre.report.ok) {
        for (const t of stepped) summary[t] = pre.report.targets[t] ?? { ok: false, ms: 0, diagnostics: [] };
      } else
        await Promise.all(
          stepped.map(async (t) => {
            const started = performance.now();
            try {
              if (t === 'web') {
                summary.web = await web!.build(n, change, pre);
                if (summary.web.ok) show.web = (timing) => web!.show(timing);
                return;
              }
              const session = sessions[t];
              const full = () =>
                buildNativeDev(roundOpts, t, undefined, pre) as Promise<NativeDevResult & { kind: 'full' }>;
              const result = await buildNativeDev(roundOpts, t, session.prev(), pre);
              summary[t] = {
                ok: true,
                ms: performance.now() - started,
                kind: result.kind,
                warnings: result.warnings,
                dir: result.kind === 'full' ? result.dir : result.state.dir,
                ...(result.kind === 'patch' && { modules: result.modules, hbcBytes: result.hbc.length }),
              };
              show[t] = (timing) => {
                // An update of a running app is quick, and the next round builds on what it left.
                // A started app reports its first screen in its own time.
                const connected = session.connected();
                const shown = session.show(result, timing, full);
                // devicectl copies are serialized so a save cannot delete a bundle in transit.
                return { shown, given: connected || opts.iosDevice ? shown : Promise.resolve() };
              };
            } catch (e: any) {
              summary[t] = failureResult(e, performance.now() - started);
            }
          }),
        );
    }
    if (opts.once && natives.length) {
      restoreNodeEnv();
      const report = await buildTargets({ ...roundOpts, targets: natives });
      process.env.NODE_ENV = 'development';
      diagnostics.push(...report.diagnostics);
      if (!aot && report.aot?.warnings) {
        aot = report.aot;
        aotText = report.aotText;
      }
      for (const [t, r] of Object.entries(report.targets) as [string, any][]) {
        summary[t] = {
          ok: r.ok,
          ms: r.ms,
          diagnostics: r.diagnostics,
          warnings: r.warnings,
          errors: r.errors,
          dir: r.dir,
        };
        if (r.ok) show[t] = (timing) => ({ shown: sessions[t].start(r.dir, timing), given: Promise.resolve() });
      }
    }
    const done = performance.now();
    const ok = targets.every((t) => summary[t]?.ok);
    emit({
      event: 'build',
      build: n,
      ok,
      ms: done - t0,
      targets: summary,
      diagnostics,
      ...(aot ? { aot } : {}),
      ...(aotText && !opts.json ? { aotText } : {}),
      files: change.files,
    });
    const timing: DevTiming = { build: n, saveAt: change.at, reason: change.reason, buildMs: done - change.at };
    const given: Promise<unknown>[] = [];
    for (const t of targets) {
      if (show[t]) {
        const update = show[t](timing);
        if (opts.once) settled.push(update.shown);
        given.push(update.given);
      } else if (t !== 'web' && summary[t] && !summary[t].ok) {
        const payload = buildErrorPayload({
          target: t,
          build: n,
          diagnostics: [...diagnostics, ...(summary[t].diagnostics ?? [])],
          errors: summary[t].errors,
          root: opts.root,
        });
        devtools?.emitException(t, payload);
        recordLastError(payload);
        given.push(sessions[t].showBuildError(payload));
      } else if (t === 'web' && summary.web && !summary.web.ok) {
        const payload = buildErrorPayload({
          target: 'web',
          build: n,
          diagnostics: [...diagnostics, ...(summary.web.diagnostics ?? [])],
          errors: summary.web.errors,
          root: opts.root,
        });
        devtools?.emitException('web', payload);
        recordLastError(payload);
      }
    }
    await Promise.all(given);
    if (ok && lastErrorPayload && (lastErrorPayload.kind === 'build' || lastErrorPayload.target === 'web')) {
      clearLastError();
    }
    if (ok && !devtoolsAutoOpened && shouldAutoOpenDevTools()) {
      devtoolsAutoOpened = true;
      openDevToolsForUser('chrome');
    }
    pruneDevBuilds(
      out,
      Object.values(sessions).map((session) => session.dir()),
    );
    return ok;
  }

  async function kick() {
    if (building || !pending) return;
    building = true;
    const change = pending;
    pending = null;
    if (reloadRequested) {
      reloadRequested = false;
      cachedPreflight = null;
      web?.reload();
      for (const s of Object.values(sessions)) s.invalidateState();
    }
    let ok = false;
    try {
      ok = await round(change);
    } catch (e: any) {
      emit({
        event: 'build',
        build,
        ok: false,
        ms: 0,
        targets: {},
        diagnostics: [e?.message ?? String(e)],
        files: change.files,
      });
    }
    building = false;
    if (opts.once) {
      const shown = ok ? await Promise.all(settled) : [false];
      await closeAll();
      process.exit(ok && shown.every(Boolean) ? 0 : 1);
    }
    if (pending) schedule();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(kick, opts.debounce);
  }
  function changed(files: string[], structural: boolean) {
    const at = performance.now();
    if (!pending) pending = { at, reason: 'save', files: [], structural: false };
    for (const f of files) if (!pending.files.includes(f)) pending.files.push(f);
    if (structural) pending.structural = true;
    schedule();
  }

  // FSEvents can replay writes made just before the watcher starts. Use ctime rather than
  // mtime so a replacement that preserves the file's modification time still reloads.
  const watchStartedAt = process.platform === 'darwin' ? performance.timeOrigin + performance.now() : 0;
  // The files there are: a change of one is an edit, a path that appears or goes is a new or
  // deleted file (an editor's atomic save renames a file that was there).
  const known = opts.once ? new Set<string>() : watchedFiles(opts.root);
  const watcher = opts.once
    ? null
    : watch(opts.root, { recursive: true }, (type, filename) => {
        const rel = filename ? String(filename) : '';
        if (!watchedChange(rel)) return;
        const file = rel.replaceAll('\\', '/');
        let exists = true;
        try {
          const stat = statSync(join(opts.root, rel));
          if (stat.isDirectory() || (watchStartedAt && stat.ctimeMs < watchStartedAt)) return;
        } catch (error: any) {
          // macOS also reports the watched directory's name as a change within itself.
          // A removal reports rename and still counts, even when the path no longer exists.
          if (watchStartedAt && error.code === 'ENOENT' && type === 'change' && rel === basename(opts.root)) return;
          exists = false;
        }
        if (NATIVE_SOURCES.has(extname(file).toLowerCase())) {
          emit({
            event: 'notice',
            message: `${file} is native code: rebuild the host app (bake dev reloads JS, CSS and assets)`,
          });
          return;
        }
        const structural = exists !== known.has(file);
        if (exists) known.add(file);
        else known.delete(file);
        if (!pending || !pending.files.includes(file)) emit({ event: 'change', files: [file] });
        changed([file], structural);
      });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    watcher?.close();
    await closeAll();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  triggerManualReload = () => {
    emit({ event: 'notice', message: 'reload   reloading all connected targets…' });
    reloadRequested = true;
    const files = pending?.files ?? [];
    pending = { at: performance.now(), reason: 'reload', files, structural: true };
    if (!building) void kick();
  };

  if (!opts.once && !opts.json) {
    const hint = formatShortcutsHint({
      hasWeb: Boolean(web),
      hasDevTools: Boolean(devtools),
      rozenitePlugins: devtools?.rozenite.plugins.length ?? 0,
    });
    shortcuts = startDevShortcuts({
      reload: () => triggerManualReload(),
      openDevTools: () => openDevToolsForUser('chrome'),
      openRozenite: () => openDevToolsForUser('rozenite'),
      copyErrorForAgent: () => copyErrorPromptForAgent(),
      openWeb: web
        ? () => {
            openDefaultBrowser(web!.url);
            emit({ event: 'notice', message: `web      opening ${web!.url}` });
          }
        : undefined,
      help: () => {
        console.log(
          formatShortcutsHelp({
            hasWeb: Boolean(web),
            hasDevTools: Boolean(devtools),
            devtoolsUrl: devtools?.devtoolsFrontendUrl(),
            rozeniteUrl: devtools?.rozeniteAppUrl(),
            webUrl: web?.url,
          }),
        );
      },
      quit: () => stop(),
    });
    if (shortcuts.active) {
      emit({ event: 'shortcuts', hint });
    }
  }

  pending = { at: performance.now(), reason: 'start', files: [], structural: false };
  await kick();
}

// ---------------------------------------------------------------------------------------------
// native targets: what the running app has, and how a round's result reaches it

interface NativeSession {
  /** What a patch may build on: the running app's modules, when its host takes updates. */
  prev(): NativeDevState | undefined;
  /** Whether the app's host is connected to the control server. */
  connected(): boolean;
  /** The directory of the full build the app runs (or was last started on). */
  dir(): string | undefined;
  /** Shows a round's result: a hot update when the host can take it, else the app started again. */
  show(
    result: NativeDevResult,
    timing: DevTiming,
    full: () => Promise<NativeDevResult & { kind: 'full' }>,
  ): Promise<boolean>;
  /** Starts the app on a build that is no HMR bundle (`--once`). */
  start(dir: string, timing: DevTiming): Promise<boolean>;
  /** The app's host connected, showing `build`. */
  hello(build: number): void;
  /** One line of the app's log, from its output or (`from: 'host'`) the control connection. */
  log(line: string, from?: 'host'): void;
  /** Intercepts `\u0001bake:dev ` structured control lines (CDP, Rozenite, error symbolication). */
  handleBridgeLine(line: string, from?: 'host' | 'output'): boolean;
  /** Routes raw `Uncaught ...` JSI console error lines to symbolication + error modal + CDP. */
  handleUncaughtConsoleError(rawText: string): void;
  /** Displays a build error modal inside the connected native host. */
  showBuildError(payload: DevErrorPayload): Promise<void>;
  /** Forces the next round to perform a full bundle reload (e.g. pressing `r`). */
  invalidateState(): void;
  dispose(): void;
}

/** A reload over the control connection may read a whole bundle from a device's storage. */
const RELOAD_TIMEOUT_MS = 30000;

function nativeSession(
  target: string,
  runner: DevRunner,
  control: DevControlServer | null,
  emit: EmitFn,
  extras: {
    root: string;
    devtools: DevToolsServer | null;
    onReloadRequest: () => void;
    onError?: (payload: DevErrorPayload) => void;
    onClearError?: () => void;
    onCopyForAgent?: (text: string) => void;
  },
): NativeSession {
  let state: NativeDevState | undefined;
  let dir: string | undefined;
  /** The build whose bundle the app was started on or last loaded: what `state` builds on. */
  let base = 0;
  let overlayShown = false;
  let applyingPatch = false;
  let lastHmrError: { name?: string; message: string; stack?: string; modules?: string[] } | null = null;
  let pendingPatchRenderError: { name?: string; message: string; stack?: string } | null = null;
  const recentBridge: { line: string; from: string; at: number }[] = [];
  const sourceMapIndex = new DevSourceMapIndex(extras.root);
  const host = () => {
    const h = control?.host(target);
    return h?.open ? h : undefined;
  };
  const bridge: NativeCdpBridge = createNativeCdpBridge({
    target,
    getHost: host,
    sourceMapIndex,
  });
  extras.devtools?.registerTarget(bridge.adapter);

  const reportSymbolicatedError = async (input: {
    kind: 'hmr' | 'runtime' | 'unhandledRejection';
    name?: string;
    message: string;
    stack?: string;
    build?: number;
    modules?: string[];
  }) => {
    const payload = await symbolicateError({ ...input, target }, sourceMapIndex, { root: extras.root });
    emit({
      event: 'error',
      target,
      kind: payload.kind,
      title: payload.title,
      formatted: formatSymbolicatedError(payload),
      payload,
    });
    extras.devtools?.emitException(target, payload);
    extras.onError?.(payload);
    overlayShown = true;
    await bridge.showErrorOverlay(payload);
  };

  // A host may write a console line to its output and send it over the control connection too:
  // the line is logged once.
  const recent: { line: string; from: string; at: number }[] = [];
  const shown = (timing: DevTiming, extra: Record<string, any>) =>
    emit({
      event: 'shown',
      target,
      build: timing.build,
      ms: performance.now() - timing.saveAt,
      buildMs: timing.buildMs,
      reason: timing.reason,
      hmr: true,
      ...extra,
    });
  return {
    prev: () => (host() ? state : undefined),
    connected: () => Boolean(host()),
    dir: () => dir,
    hello(shows) {
      // A host that shows another bundle than the one bake dev gave it last has none of its patches.
      if (shows !== base) state = undefined;
    },
    invalidateState() {
      state = undefined;
    },
    async showBuildError(payload) {
      overlayShown = true;
      await bridge.showErrorOverlay(payload);
    },
    handleUncaughtConsoleError(rawText) {
      if (applyingPatch) return;
      const body = rawText.replace(/^Uncaught\s+/, '');
      const firstLine = body.split(/\r?\n/)[0] ?? body;
      const m = /^([A-Za-z_$][\w$]*Error):\s*(.*)$/.exec(firstLine);
      void reportSymbolicatedError({
        kind: 'runtime',
        name: m?.[1] ?? 'Error',
        message: m?.[2] ?? firstLine,
        stack: body,
        build: base || undefined,
      });
    },
    handleBridgeLine(line, from) {
      const event = parseNativeDevEvent(line);
      if (!event) return false;
      const now = performance.now();
      while (recentBridge.length && now - recentBridge[0].at > 1000) recentBridge.shift();
      const source = from ?? 'output';
      const payloadKey = line.slice(line.indexOf(DEV_EVENT_PREFIX));
      const twin = recentBridge.findIndex((r) => r.line === payloadKey && r.from !== source);
      if (twin >= 0) {
        recentBridge.splice(twin, 1);
        return true;
      }
      recentBridge.push({ line: payloadKey, from: source, at: now });
      if (bridge.handleEvent(event)) return true;
      switch (event.type) {
        case 'cdpConsole':
          extras.devtools?.emitConsole(target, event.level, event.args, event.timestamp);
          return true;
        case 'cdpBinding':
          extras.devtools?.emitBindingCalled(target, event.name, event.payload);
          return true;
        case 'cdpNetwork':
          extras.devtools?.emitNetworkEvent(target, event);
          return true;
        case 'reloadRequest':
          extras.onReloadRequest();
          return true;
        case 'copyForAgent':
          extras.onCopyForAgent?.(event.text);
          return true;
        case 'openEditor': {
          if (typeof event.file !== 'string' || !event.file.trim()) return true;
          const opened = openFileInEditor(
            event.file,
            typeof event.line === 'number' ? event.line : 1,
            typeof event.column === 'number' ? event.column : 1,
            extras.root,
          );
          if (!opened.ok && opened.error) {
            emit({ event: 'notice', message: `${target}  open in editor: ${opened.error}` });
          }
          return true;
        }
        case 'hmrError':
          lastHmrError = {
            name: event.name,
            message: event.message,
            stack: event.stack,
            modules: event.modules,
          };
          return true;
        case 'error':
          if (applyingPatch) {
            // React Fast Refresh catches render errors inside `performReactRefresh` and reports
            // them via `onUncaughtError` without throwing out of `__bakeHmr.apply()`. Buffer the
            // first render error so `show()` symbolicates and presents it once the patch returns.
            if (!pendingPatchRenderError) {
              pendingPatchRenderError = {
                name: event.name,
                message: event.message,
                stack: event.stack,
              };
            }
            return true;
          }
          void reportSymbolicatedError({
            kind: event.kind === 'unhandledRejection' ? 'unhandledRejection' : 'runtime',
            name: event.name,
            message: event.message,
            stack: event.stack,
            build: base || undefined,
          });
          return true;
        default:
          return true;
      }
    },
    log(line, from) {
      const now = performance.now();
      while (recent.length && now - recent[0].at > 1000) recent.shift();
      const source = from ?? 'output';
      const twin = recent.findIndex((r) => r.line === line && r.from !== source);
      if (twin >= 0) {
        recent.splice(twin, 1);
        return;
      }
      recent.push({ line, from: source, at: now });
      emit({ event: 'log', target, line });
    },
    start(buildDir, timing) {
      state = undefined;
      dir = buildDir;
      base = timing.build;
      return runner.load(buildDir, timing);
    },
    async show(result, timing, full) {
      if (result.kind === 'full' && result.devModules) {
        sourceMapIndex.setFullBundle(result.devModules, result.hbcMap);
        extras.devtools?.notifyScriptsUpdated(target);
      } else if (result.kind === 'patch' && result.patchModules) {
        sourceMapIndex.addPatch(['patch.js', 'patch.hbc'], result.patchModules, result.hbcMap);
      }
      let conn = host();
      if (result.kind !== 'full' && conn && state) {
        const had = state;
        let answer = { ok: true, level: 0, ms: 0 } as Awaited<ReturnType<typeof conn.request>>;
        let applyMs = 0;
        const css = result.css;
        const cssChanged = css !== undefined && css !== had.css;
        if (cssChanged) {
          answer = await conn.request({ type: 'css', key: 'app.css' }, Buffer.from(css, 'utf8'));
          if (answer.ok) {
            applyMs += answer.ms;
            state = { ...had, css };
          }
        }
        if (answer.ok && result.kind === 'patch') {
          lastHmrError = null;
          pendingPatchRenderError = null;
          applyingPatch = true;
          try {
            const pendingAnswer = conn.request({ type: 'js', modules: result.modules }, result.hbc);
            if (conn.lastSeq > 0) sourceMapIndex.aliasLatestPatch(`hmr-${conn.lastSeq}.hbc`);
            answer = await pendingAnswer;
          } finally {
            applyingPatch = false;
          }
          if (answer.ok) applyMs += answer.ms;
        }
        if (answer.ok) {
          state = result.state;
          if (pendingPatchRenderError) {
            const renderErr = pendingPatchRenderError;
            pendingPatchRenderError = null;
            await reportSymbolicatedError({
              kind: 'hmr',
              name: renderErr.name,
              message: renderErr.message,
              stack: renderErr.stack,
              build: timing.build,
              modules: result.kind === 'patch' ? result.modules : undefined,
            });
            return false;
          }
          if (overlayShown) {
            overlayShown = false;
            await bridge.hideErrorOverlay();
            extras.onClearError?.();
          }
          shown(timing, {
            level: result.kind === 'patch' ? answer.level : 0,
            applyMs,
            ...(result.kind === 'patch' && { modules: result.modules }),
          });
          return true;
        }
        pendingPatchRenderError = null;
        if (!answer.needsReload) {
          // The app rolled the update back and runs what it had: symbolicate & show the error modal!
          const captured = lastHmrError;
          lastHmrError = null;
          await reportSymbolicatedError({
            kind: 'hmr',
            name: captured?.name,
            message: captured?.message ?? answer.message,
            stack: captured?.stack ?? answer.message,
            build: timing.build,
            modules: captured?.modules ?? (result.kind === 'patch' ? result.modules : undefined),
          });
          emit({
            event: 'notice',
            message: `${target}  build ${timing.build} was not applied, the app keeps what it runs: ${answer.message}`,
          });
          return false;
        }
        emit({
          event: 'notice',
          message: `${target}  build ${timing.build} needs the whole bundle (${answer.message.replace(/^.*__BAKE_HMR_RELOAD__:?\s*/, '')})`,
        });
        try {
          result = await full();
          if (result.kind === 'full' && result.devModules) {
            sourceMapIndex.setFullBundle(result.devModules, result.hbcMap);
            extras.devtools?.notifyScriptsUpdated(target);
          }
        } catch (e: any) {
          emit({ event: 'notice', message: `${target}  build ${timing.build}: ${errorLines(e).join('\n')}` });
          return false;
        }
      }
      if (result.kind !== 'full') {
        // The host went away between the build and now: the next round builds a whole bundle.
        state = undefined;
        emit({
          event: 'notice',
          message: `${target}  build ${timing.build} was not applied: the host is not connected`,
        });
        return false;
      }
      state = undefined;
      conn = host();
      if (conn) {
        const from = runner.place ? await runner.place(result.dir, timing) : resolve(result.dir);
        const answer = from
          ? await conn.request({ type: 'reload', build: timing.build, dir: from }, undefined, RELOAD_TIMEOUT_MS)
          : null;
        if (answer?.ok) {
          state = result.state;
          dir = result.dir;
          base = timing.build;
          overlayShown = false;
          shown(timing, { level: 3, applyMs: answer.ms, dir: result.dir, hbc: join(result.dir, 'app.hbc') });
          return true;
        }
        if (answer)
          emit({
            event: 'notice',
            message: `${target}  build ${timing.build} could not be loaded in the running app (${answer.message}): starting it again`,
          });
      }
      // The app starts on this bundle: once its host connects, the next round is a patch on it.
      state = result.state;
      dir = result.dir;
      base = timing.build;
      overlayShown = false;
      return runner.load(result.dir, timing);
    },
    dispose() {
      bridge.dispose();
      extras.devtools?.unregisterTarget(target);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// web

interface WebRunner {
  url: string;
  /** Checks the round: every module the page loads transforms, and has no fail-closed finding. */
  build(n: number, change: PendingChange, pre: Preflight): Promise<RoundResult>;
  /** Gives the page the round that passed: `given` once the dev server sent it, `shown` (true)
   *  once a page reported it drawn (a page that loads later reports it too). */
  show(timing: DevTiming): { shown: Promise<boolean>; given: Promise<void> };
  /** Forces a full reload of all connected web pages. */
  reload(): void;
  close(): Promise<void>;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
};

const WEB_ENTRY = '/.bake/web-entry.js';
/** The page's side of bake dev, a module of the dev server. */
const DEV_CLIENT = 'bake:dev-client';
const DEV_CLIENT_ID = '\0' + DEV_CLIENT;
const DEV_CLIENT_URL = '/@id/__x00__' + DEV_CLIENT;
/** Where the bundler's React refresh wrapper imports the refresh runtime from. */
const REACT_REFRESH = '/@react-refresh';

/**
 * The page's side: React's refresh hook before React loads, then the report of each drawn build.
 * A hot update is drawn once the bundler's client applied every update of the round (React
 * refreshes on a short timer after the last one) and two frames passed.
 */
function devClient(react: boolean): string {
  return createWebDevClientSource({ react, reactRefreshUrl: REACT_REFRESH });
}

const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

async function webRunner(
  opts: DevOptions,
  emit: EmitFn,
  devtools: DevToolsServer | null = null,
  onError?: (payload: DevErrorPayload) => void,
): Promise<WebRunner> {
  let build = 0; // the last round that passed
  let failure: string[] = []; // the last round's errors, when it failed
  let failurePayload: DevErrorPayload | null = null;
  let failureSeq = 0;
  let vite: any = null;
  let renderer: string | undefined;
  let plugins: ReturnType<typeof webPlugins> | null = null;
  /** The files saved since the page last got a round (a failed round keeps them). */
  const held = new Set<string>();
  let structural = false;
  /** What the dev server sent the page while a round was released. */
  let sent = { updates: 0, reload: false };
  /** One resolver per file change handed to the dev server, settled when it has sent the update. */
  const handled: (() => void)[] = [];
  const waiting = new Map<number, { timing: DevTiming; resolve: (ok: boolean) => void }>();
  const pendingWebEval = new Map<number, { resolve: (r: any) => void; timer: ReturnType<typeof setTimeout> }>();
  let nextWebEvalId = 1;
  let opened = false;
  let noRefreshNotice = false;
  /** The generated entry the page last got. */
  let entry: string | null = null;

  /** Resolve a browser stack frame URL (`src/App.tsx`) through Vite's module transform source map. */
  const resolveWebFrame: WebFrameResolver = async (urlPath, line, column) => {
    if (!vite || !urlPath) return null;
    try {
      const env = vite.environments.client;
      const mod = await env.moduleGraph.getModuleByUrl(urlPath);
      const tr = mod?.transformResult;
      const map = tr?.map;
      if (map && typeof map.mappings === 'string' && Array.isArray(map.sources) && typeof tr.code === 'string') {
        const starts = lineStartsOf(tr.code);
        if (line >= 1 && line <= starts.length) {
          const decoded = decodeMappings(map);
          const pos = originalPosition(map, decoded, starts, starts[line - 1] + Math.max(0, column - 1));
          if (pos) {
            const rawSource = pos.source;
            const abs = isAbsolute(rawSource)
              ? rawSource
              : mod.file
                ? resolve(dirname(mod.file), rawSource)
                : resolve(opts.root, rawSource);
            const rel = relative(real(opts.root), real(abs)).replaceAll('\\', '/');
            const file = rel.startsWith('..') || isAbsolute(rel) ? rawSource : rel;
            return { file, line: pos.line, column: pos.column + 1, abs };
          }
        }
      }
      if (mod?.file) {
        const rel = relative(real(opts.root), real(mod.file)).replaceAll('\\', '/');
        if (!rel.startsWith('..') && !isAbsolute(rel)) {
          return { file: rel, line, column, abs: mod.file };
        }
      }
    } catch {}
    return null;
  };

  devtools?.registerTarget({
    id: 'web',
    title: 'BakeNative (web)',
    description: 'BakeNative web target',
    platform: 'web',
    evaluate(expression) {
      if (!vite) return Promise.resolve({ exceptionDetails: { text: 'Web dev server is not ready yet' } });
      const id = nextWebEvalId++;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingWebEval.delete(id);
          resolve({ exceptionDetails: { text: 'Evaluation timed out on web page' } });
        }, 5000);
        pendingWebEval.set(id, { resolve, timer });
        vite.environments.client.hot.send('bake:cdp-eval', { id, expression });
      });
    },
  });

  const assetOf = (name: string) => {
    for (const e of plugins?.images.assets.values() ?? []) if (e.file === name) return e;
    return null;
  };

  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname === '/__bake/build') {
      res
        .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ build, failureSeq }));
      return;
    }
    if (url.pathname === '/__bake/open-editor' && req.method === 'POST') {
      // Require application/json (forces CORS preflight; blocks simple no-cors form/text CSRF)
      // and restrict Origin strictly to this dev server's own port (prevents cross-port localhost CSRF).
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
      const origin = req.headers.origin;
      const ownOrigins = new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`, `http://[::1]:${port}`]);
      if (
        !contentType.startsWith('application/json') ||
        fetchSite === 'cross-site' ||
        (origin !== undefined && !ownOrigins.has(origin))
      ) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      const MAX_BODY_BYTES = 16 * 1024;
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let tooLarge = false;
      req.on('data', (c: Buffer | string) => {
        if (tooLarge) return;
        const buf = typeof c === 'string' ? Buffer.from(c, 'utf8') : c;
        totalBytes += buf.length;
        if (totalBytes > MAX_BODY_BYTES) {
          tooLarge = true;
          res.writeHead(413).end('Payload Too Large');
          req.destroy();
          return;
        }
        chunks.push(buf);
      });
      req.on('end', () => {
        if (tooLarge) return;
        let msg: any;
        try {
          msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          res.writeHead(400).end();
          return;
        }
        if (typeof msg?.file !== 'string' || !msg.file) {
          res.writeHead(400).end();
          return;
        }
        const opened = openFileInEditor(
          msg.file,
          typeof msg.line === 'number' ? msg.line : 1,
          typeof msg.column === 'number' ? msg.column : 1,
          opts.root,
        );
        res
          .writeHead(opened.ok ? 200 : 400, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          .end(JSON.stringify(opened));
      });
      return;
    }
    if (url.pathname === '/__bake/symbolicate' && req.method === 'POST') {
      if (!isAllowedDevToolsOrigin(req.headers.origin)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      const MAX_BODY_BYTES = 256 * 1024;
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let tooLarge = false;
      req.on('data', (c: Buffer | string) => {
        if (tooLarge) return;
        const buf = typeof c === 'string' ? Buffer.from(c, 'utf8') : c;
        totalBytes += buf.length;
        if (totalBytes > MAX_BODY_BYTES) {
          tooLarge = true;
          res.writeHead(413).end('Payload Too Large');
          req.destroy();
          return;
        }
        chunks.push(buf);
      });
      req.on('end', () => {
        if (tooLarge) return;
        let msg: any;
        try {
          msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          res.writeHead(400).end();
          return;
        }
        void symbolicateError(
          {
            kind:
              msg?.kind === 'hmr' || msg?.kind === 'unhandledRejection' || msg?.kind === 'build' ? msg.kind : 'runtime',
            name: typeof msg?.name === 'string' ? msg.name : undefined,
            message: String(msg?.message ?? 'Unknown error'),
            stack: typeof msg?.stack === 'string' ? msg.stack : '',
            target: 'web',
            build: typeof msg?.build === 'number' ? msg.build : build || undefined,
          },
          null,
          { root: opts.root, webResolver: resolveWebFrame },
        )
          .then((payload) => {
            devtools?.emitException('web', payload);
            onError?.(payload);
            if (!res.writableEnded) {
              res
                .writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
                .end(JSON.stringify(payload));
            }
          })
          .catch(() => {
            if (!res.writableEnded) res.writeHead(500).end();
          });
      });
      return;
    }
    if (url.pathname === '/__bake/shown' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(204).end();
        let msg;
        try {
          msg = JSON.parse(body);
        } catch {
          return;
        }
        const w = waiting.get(msg.build);
        if (!w) return;
        waiting.delete(msg.build);
        emit({
          event: 'shown',
          target: 'web',
          build: msg.build,
          ms: performance.now() - w.timing.saveAt,
          buildMs: w.timing.buildMs,
          reason: w.timing.reason,
          text: msg.text,
          hmr: msg.hmr === true,
          page: msg.page,
        });
        w.resolve(true);
      });
      return;
    }
    const path = decodeURIComponent(url.pathname);
    // The images the app's modules name (assets.ts): `bake build` copies them next to the page.
    if (path.startsWith('/assets/')) {
      const asset = assetOf(path.slice('/assets/'.length));
      if (asset) {
        res.writeHead(200, {
          'content-type': TYPES[extname(asset.abs).toLowerCase()] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        createReadStream(asset.abs).pipe(res);
        return;
      }
    }
    if (path === '/' || path === '/index.html') {
      const headers = { 'content-type': TYPES['.html'], 'cache-control': 'no-store' };
      // Before the first round that passes: a page that loads again once there is one.
      if (!vite || !build) {
        res.writeHead(200, headers).end(renderWebWaitingPage(failurePayload, failure, failureSeq));
        return;
      }
      const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><script>window.__bakeBuild = ${build};</script><script type="module" src="${DEV_CLIENT_URL}"></script></head>
<body><div id="root"></div><script type="module" src="${WEB_ENTRY}"></script></body></html>
`;
      vite.transformIndexHtml('/', html).then(
        (page: string) => res.writeHead(200, headers).end(page),
        (e: any) => res.writeHead(500, { 'content-type': 'text/plain' }).end(String(e?.message ?? e)),
      );
      return;
    }
    if (!vite) {
      res.writeHead(503).end();
      return;
    }
    vite.middlewares(req, res, () => res.writeHead(404).end());
  };

  const server = createServer(handle);
  let fellBack = false;
  const port = await new Promise<number>((done, fail) => {
    server.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EADDRINUSE' || opts.port === 0 || opts.portExplicit) return fail(e);
      fellBack = true;
      server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port));
    });
    server.listen(opts.port, '127.0.0.1', () => done((server.address() as AddressInfo).port));
  });
  const url = `http://localhost:${port}/`;
  if (fellBack) emit({ event: 'notice', message: `web      port ${opts.port} is in use; serving on ${url}` });
  emit({ event: 'serve', target: 'web', url, port });
  if (opts.once && !opts.open)
    emit({ event: 'notice', message: `web      waiting for a browser to open ${url} (or pass --open)` });

  /** The dev server of the app's bundler for `pre`'s renderer (made on the first round). */
  async function devServer(pre: Preflight) {
    if (vite && renderer === pre.opts.renderer) return;
    if (vite) await vite.close();
    vite = null;
    renderer = pre.opts.renderer;
    const tools = pre.tools;
    const react = Boolean(tools.react);
    if (!tools.createServer) throw new Error("the app's bundler has no dev server (vite.createServer)");
    const web = (plugins = webPlugins({ ...opts, renderer }, pre.gen, tools, 'dev'));
    const refresh = react ? tools.reactRefreshWrapperPlugin : undefined;
    if (react && !refresh && !noRefreshNotice) {
      noRefreshNotice = true;
      emit({
        event: 'notice',
        message:
          "web      React Fast Refresh needs the bundler's refresh wrapper (vite/internal), which this vite does not have: a saved change loads the page again",
      });
    }
    const packages = [coreRoot, cliRoot, tools.adapter].filter((p): p is string => Boolean(p));
    const viteRoot = real(opts.root);
    vite = await tools.createServer({
      root: viteRoot,
      base: '/',
      configFile: false,
      envDir: false,
      appType: 'custom',
      mode: 'development',
      cacheDir: join(opts.root, '.bake/vite'),
      logLevel: 'silent',
      clearScreen: false,
      resolve: { dedupe: react ? ['react', 'react-dom'] : ['octane'] },
      define: { ...defines('web', { ...opts, renderer }), 'process.env.NODE_ENV': '"development"' },
      ...(react && {
        oxc: {
          jsx: { runtime: 'automatic', development: true, refresh: Boolean(refresh) },
          jsxRefreshInclude: [/\.[tj]sx?$/],
          jsxRefreshExclude: [/\/node_modules\//],
        },
      }),
      plugins: [
        {
          name: 'bake-dev-client',
          resolveId: (id: string) =>
            id === DEV_CLIENT || id === DEV_CLIENT_ID ? DEV_CLIENT_ID : react && id === REACT_REFRESH ? id : undefined,
          load: (id: string) =>
            id === DEV_CLIENT_ID
              ? devClient(react)
              : react && id === REACT_REFRESH
                ? readFileSync(tools.refreshRuntime!, 'utf8')
                : undefined,
        },
        ...web.plugins,
        ...(refresh
          ? [
              refresh({
                cwd: opts.root,
                include: [/\.[tj]sx?(?:$|\?)/],
                exclude: [/\/node_modules\//],
                jsxImportSource: 'react',
                reactRefreshHost: '',
              }),
            ]
          : []),
      ],
      optimizeDeps: {
        entries: ['.bake/web-entry.js'],
        include: react ? ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'] : [],
        rolldownOptions: { transform: { define: { 'process.env.NODE_ENV': '"development"' } } },
      },
      server: {
        middlewareMode: true,
        // bake dev watches the project itself, and hands the dev server only the rounds that pass.
        watch: null,
        hmr: { server },
        // The app's packages may be linked from outside the project (a workspace, a store).
        fs: {
          allow: [
            ...new Set(
              [
                opts.root,
                join(opts.root, 'node_modules'),
                ...packages,
                ...(opts.styles ?? []).filter((s) => isAbsolute(s)).map((s) => dirname(s)),
              ].flatMap((p) => [p, real(p)]),
            ),
          ],
        },
        hotUpdateEnvironments: async (devServer: any, hmr: (environment: any) => Promise<void>) => {
          try {
            await hmr(devServer.environments.client);
          } finally {
            handled.shift()?.();
          }
        },
      },
    });
    const hot = vite.environments.client.hot;
    const send = hot.send.bind(hot);
    hot.send = (...args: any[]) => {
      const payload = args[0];
      if (payload?.type === 'update') sent.updates++;
      else if (payload?.type === 'full-reload') sent.reload = true;
      return send(...args);
    };
    hot.on('bake:page', (data: any, client: any) => {
      if (Number(data?.build) < build) client.send({ type: 'full-reload', path: '*' });
    });
    hot.on('bake:cdp-binding', (data: any) => {
      if (typeof data?.name === 'string' && typeof data?.payload === 'string') {
        devtools?.emitBindingCalled('web', data.name, data.payload);
      }
    });
    hot.on('bake:cdp-eval-result', (data: any) => {
      const pending = pendingWebEval.get(Number(data?.id));
      if (!pending) return;
      pendingWebEval.delete(Number(data.id));
      clearTimeout(pending.timer);
      if (data.ok) {
        pending.resolve({
          result: { type: data.type ?? 'undefined', value: data.value, description: data.description },
        });
      } else {
        pending.resolve({ exceptionDetails: { text: String(data.error ?? 'Error'), stack: data.stack } });
      }
    });
  }

  /** Transforms every module the page loads, from its entry. Returns the errors and the modules' ids. */
  async function walk() {
    const env = vite.environments.client;
    const seen = new Set<string>();
    const ids = new Set<string>();
    const errors: any[] = [];
    const visit = async (requested: string): Promise<void> => {
      // As the dev server's own middleware reads a virtual module's URL.
      const moduleUrl = requested.startsWith('/@id/')
        ? requested.slice('/@id/'.length).replace('__x00__', '\0')
        : requested;
      if (seen.has(moduleUrl)) return;
      seen.add(moduleUrl);
      try {
        await env.transformRequest(moduleUrl);
      } catch (e) {
        errors.push(e);
        return;
      }
      const mod = await env.moduleGraph.getModuleByUrl(moduleUrl);
      if (!mod) return;
      if (mod.id) ids.add(mod.id);
      await Promise.all([...mod.importedModules].map((m: any) => visit(m.url)));
    };
    await visit(DEV_CLIENT_URL);
    await visit(WEB_ENTRY);
    return { errors, ids };
  }

  const inProject = (file: unknown): string | undefined => {
    if (typeof file !== 'string' || !file) return undefined;
    const clean = file.split('?')[0];
    if (!isAbsolute(clean)) return clean;
    const rel = relative(real(opts.root), real(clean));
    return rel.startsWith('..') || isAbsolute(rel) ? clean : rel.replaceAll('\\', '/');
  };

  return {
    url,
    async build(n, change, pre) {
      const t0 = performance.now();
      const rootReal = real(opts.root);
      for (const f of change.files) held.add(resolve(rootReal, f).replaceAll('\\', '/'));
      if (change.structural) structural = true;
      const fail = (lines: string[], errors?: any[]): RoundResult => {
        failure = lines;
        // Send BakeNative's structured source-mapped error payload so <bake-error-overlay>
        // displays the code frame and stack modal without tearing down the page state.
        const payload = buildErrorPayload({
          target: 'web',
          build: n,
          diagnostics: lines,
          errors,
          root: opts.root,
        });
        failurePayload = payload;
        failureSeq++;
        vite?.environments.client.hot.send('bake:error', payload);
        return { ok: false, ms: performance.now() - t0, diagnostics: lines, ...(errors?.length ? { errors } : {}) };
      };
      const findings = (found: BuildFinding[]): RoundResult => {
        try {
          throwErrors(found, 'web');
        } catch (e: any) {
          const failed = failureResult(e, 0);
          return fail(failed.diagnostics!, failed.errors);
        }
        return fail([]);
      };
      try {
        const locked = webModuleFindings(opts.root);
        if (locked.length) return findings(locked);
        await devServer(pre);
        const web = plugins!;
        const env = vite.environments.client;
        // The generated entry is no watched file: a round that wrote another one (the app gained
        // src/styles.css, a native module's web side) is one the page loads again for.
        const generated = readFileSync(join(pre.gen, 'web-entry.js'), 'utf8');
        if (entry !== null && entry !== generated) structural = true;
        entry = generated;
        for (const file of held) {
          // A changed image is another asset (its name has its hash): the modules that name it load again.
          const abs = [...web.images.assets.keys()].find(
            (a) => real(a).replaceAll('\\', '/') === real(file).replaceAll('\\', '/'),
          );
          if (abs) {
            web.images.assets.delete(abs);
            structural = true;
          }
          env.moduleGraph.onFileChange(file);
        }
        if (structural) env.moduleGraph.invalidateAll();
        let { errors, ids } = await walk();
        // The control baseline is in its layer while a stylesheet of the app has a layer of its own.
        const baseline = web.baseline!;
        baseline.keep(ids);
        if (!errors.length && baseline.stale() && baseline.controls) {
          const controls = env.moduleGraph.getModuleById(baseline.controls);
          if (controls) {
            env.moduleGraph.invalidateModule(controls);
            if (controls.file) held.add(controls.file);
            ({ errors, ids } = await walk());
          }
        }
        const found = failClosed(web.ledger!.of(ids), opts.root);
        // A finding says more than the error the bundler stopped at (an import that did not resolve).
        if (found.length) return findings(found);
        if (errors.length) {
          const normalizedErrors = errors.map((e) => ({
            message: String(e?.message ?? e),
            name: typeof e?.name === 'string' ? e.name : undefined,
            code: typeof e?.code === 'string' ? e.code : undefined,
            pluginCode: typeof e?.pluginCode === 'string' ? e.pluginCode : undefined,
            help: typeof e?.help === 'string' ? e.help : undefined,
            hint: typeof e?.hint === 'string' ? e.hint : undefined,
            id: inProject(e?.id ?? e?.loc?.file),
            loc: e?.loc && { ...e.loc, file: inProject(e.loc.file) },
          }));
          return fail(errorLines({ errors: normalizedErrors }), normalizedErrors);
        }
      } catch (e: any) {
        return fail(errorLines(e));
      }
      failure = [];
      failurePayload = null;
      return { ok: true, ms: performance.now() - t0 };
    },
    show(timing) {
      build = timing.build;
      for (const [b, w] of waiting) {
        waiting.delete(b);
        w.resolve(false);
      } // a newer build replaced it
      const shown = new Promise<boolean>((done) => waiting.set(build, { timing, resolve: done }));
      return { shown, given: release() };
    },
    reload() {
      if (!vite) return;
      const env = vite.environments.client;
      env.moduleGraph.invalidateAll();
      env.hot.send({ type: 'full-reload', path: '*' });
    },
    async close() {
      for (const [, p] of pendingWebEval) {
        clearTimeout(p.timer);
        p.resolve({ exceptionDetails: { text: 'Web dev server closed' } });
      }
      pendingWebEval.clear();
      devtools?.unregisterTarget('web');
      for (const [, w] of waiting) w.resolve(false);
      waiting.clear();
      await vite?.close().catch(() => {});
      server.closeAllConnections?.();
      await new Promise<unknown>((done) => server.close(done));
    },
  };

  /** Hands the files saved since the last round that passed to the dev server, and so to the page. */
  async function release() {
    const env = vite.environments.client;
    env.hot.send('bake:build', { build });
    sent = { updates: 0, reload: false };
    const files = [...held];
    held.clear();
    if (structural) {
      structural = false;
      env.moduleGraph.invalidateAll();
      env.hot.send({ type: 'full-reload', path: '*' });
    } else if (files.length) {
      // The dev server takes each file as its own watcher would have reported it.
      const updates = files.map(
        (file) =>
          new Promise<void>((done) => {
            const timer = setTimeout(done, 5000);
            handled.push(() => {
              clearTimeout(timer);
              done();
            });
            vite.watcher.emit('change', file);
          }),
      );
      await Promise.all(updates);
      handled.length = 0;
    }
    env.hot.send('bake:released', { build, updates: sent.updates, reload: sent.reload });
    if (opts.open && !opened) {
      opened = true;
      openBrowser(url);
    }
  }
}

function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
}

// ---------------------------------------------------------------------------------------------
// windows

/** The host exe and the Hermes DLLs it loads, copied under .bake/dev/host (cargo can rebuild the original while it runs). */
export function windowsHost(opts: { root: string; host?: string }): string {
  // An npm install brings bakenative-app.exe in @bake-native/toolchain-win32-x64. In a source checkout its
  // own build (`pnpm windows -- --no-run`) comes first, so bake dev runs the host being edited.
  const checkout = existsSync(join(repo, 'native/rust/Cargo.toml'));
  let exe: string | undefined;
  if (opts.host) {
    if (!existsSync(opts.host)) throw new Error(`Windows host exe not found: ${opts.host}`);
    exe = opts.host;
  } else {
    const staged = checkout
      ? [
          join(repo, 'examples/windows/dist/BakeNative/bakenative-app.exe'),
          join(repo, 'native/rust/target/release/bakenative-app.exe'),
        ]
          .filter((p) => existsSync(p))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
      : [];
    const candidates = [...staged, packagedTool('bakenative-app')].filter((p): p is string => Boolean(p));
    exe = candidates.find((p) => existsSync(p));
    if (!exe)
      throw new Error(
        checkout
          ? `no Windows host exe: pass --host <bakenative-app.exe> (or set BAKE_WINDOWS_HOST), or stage one with \`pnpm windows -- --no-run\`. Looked at:\n  ${candidates.join('\n  ')}`
          : 'no Windows host exe: @bake-native/toolchain-win32-x64 (an optional dependency of bake-native) is not installed. Reinstall bake-native with optional dependencies, or pass --host <bakenative-app.exe> (or set BAKE_WINDOWS_HOST).',
      );
  }
  const base = process.env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts');
  const artifacts = existsSync(join(base, 'hermesvm.dll')) ? base : join(base, 'windows/x64');
  const stage = join(opts.root, '.bake/dev-host');
  mkdirSync(stage, { recursive: true });
  // The VC++ runtime: the toolchain package carries it next to the exe; elsewhere the system's is used.
  for (const dll of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) {
    const from = join(exe, '..', dll);
    if (existsSync(from) && (!existsSync(join(stage, dll)) || statSync(join(stage, dll)).size !== statSync(from).size))
      copyFileSync(from, join(stage, dll));
  }
  const st = statSync(exe);
  const copy = join(stage, `${basename(exe, '.exe')}-${st.size}-${Math.floor(st.mtimeMs)}.exe`);
  if (!existsSync(copy)) copyFileSync(exe, copy);
  // The Hermes DLLs the exe loads: hermesvm.dll, and the JSI bridge when the exe has it as a DLL
  // of its own (a host that links the bridge names only hermesvm.dll).
  const image = readFileSync(exe);
  for (const dll of ['bakenative_hermes.dll', 'hermesvm.dll']) {
    const from = [join(exe, '..', dll), join(artifacts, dll)].find((p) => existsSync(p));
    if (!from) {
      if (dll !== 'hermesvm.dll' && !image.includes(dll) && image.includes('hermesvm.dll')) continue;
      throw new Error(`${dll} is not next to ${exe} nor in ${artifacts}: run \`pnpm hermes\` first`);
    }
    if (!existsSync(join(stage, dll)) || statSync(join(stage, dll)).size !== statSync(from).size)
      copyFileSync(from, join(stage, dll));
  }
  return copy;
}

/** How a desktop host is told its bundle and bake dev's control server: arguments, and the environment. */
function desktopLaunch(dir: string, timing: DevTiming, address: string | undefined) {
  const bundle = [join(dir, 'app.hbc'), join(dir, 'app.js')].find((p) => existsSync(p)) ?? join(dir, 'app.hbc');
  return {
    args: ['--bundle', bundle, ...(address ? ['--dev-server', address] : [])],
    env: {
      ...process.env,
      BAKE_BUNDLE: resolve(dir),
      ...(address && { BAKE_DEV_SERVER: address, BAKE_DEV_BUILD: String(timing.build) }),
    },
  };
}

// GPUI links the selected adapters into its executable. A changed native plan
// needs a new process, while ordinary JS edits still use the control connection.
function desktopRunner(
  target: 'windows' | 'mac',
  opts: DevOptions,
  emit: EmitFn,
  address: string | undefined,
  log: (line: string) => void,
): DevRunner {
  const win = target === 'windows';
  if (win && process.platform !== 'win32') throw new Error('bake dev --target windows runs on Windows');
  if (!win && process.platform !== 'darwin') throw new Error('bake dev --target mac runs on macOS');
  const normal = () =>
    win ? gpuiRunner(target, windowsHost(opts), emit, address, log) : macRunner(opts, emit, address, log);
  if (opts.host || (!win && process.env.BAKE_MAC_HOST) || !opts.locales?.length) return normal();
  const key = (dir: string) =>
    JSON.stringify(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).intl ?? null);
  let active: DevRunner | undefined;
  let current: string | undefined;
  return {
    async load(dir, timing) {
      const next = key(dir);
      if (!active || current !== next) {
        let host: DevRunner;
        if (next === 'null') host = normal();
        else {
          const manifest = join(repo, 'native/rust/Cargo.toml');
          if (!existsSync(manifest))
            throw new Error('GPUI Intl development requires a BakeNative source checkout or a linked --host.');
          const targetDir = join(opts.root, '.bake/desktop-cargo');
          emit({ event: 'notice', message: `${target}  building GPUI with the bundle's Intl extensions` });
          await run(
            'cargo',
            [
              'build',
              '--locked',
              '--release',
              '--manifest-path',
              manifest,
              '-p',
              'bake-host-gpui',
              '--bin',
              'bakenative-app',
              '--target-dir',
              targetDir,
            ],
            {
              cwd: repo,
              maxBuffer: 32 << 20,
              windowsHide: true,
              env: { ...process.env, BAKE_APP_INTL_DIR: join(opts.root, '.bake/native', target, 'gpui-intl') },
            },
          );
          const exe = join(targetDir, 'release', win ? 'bakenative-app.exe' : 'bakenative-app');
          host = gpuiRunner(target, win ? windowsHost({ root: opts.root, host: exe }) : exe, emit, address, log);
        }
        await active?.close();
        active = host;
        current = next;
      }
      return active.load(dir, timing);
    },
    async place(dir) {
      return current === key(dir) ? resolve(dir) : null;
    },
    shown(build, phase, ms) {
      active?.shown?.(build, phase, ms);
    },
    async close() {
      await active?.close();
    },
  };
}

function gpuiRunner(
  target: 'windows' | 'mac',
  exe: string,
  emit: EmitFn,
  address: string | undefined,
  log: (line: string) => void,
): DevRunner {
  emit({ event: 'notice', message: `${target}  host ${exe}` });
  let child: ChildProcess | null = null;
  let generation = 0;
  /** The launch whose first screen is awaited: the host's own `shown` may end it. */
  let launch: { build: number; shown(phase: string, ms: number): void } | null = null;

  function stopChild(): Promise<void> {
    const c = child;
    child = null;
    if (!c || c.exitCode !== null) return Promise.resolve();
    return new Promise<void>((done) => {
      c.once('exit', () => done());
      c.kill();
    });
  }

  return {
    async load(dir: string, timing: DevTiming) {
      const gen = ++generation;
      launch = null;
      await stopChild();
      const report = join(dir, 'launch-report.json');
      rmSync(report, { force: true });
      const spawnAt = performance.now();
      const { args, env } = desktopLaunch(dir, timing, address);
      const c = spawn(exe, [...args, '--launch-report', report], {
        cwd: dir,
        env: { ...env, BAKE_NO_DIALOGS: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: false,
      });
      child = c;
      emit({ event: 'launch', target, build: timing.build, pid: c.pid });
      for (const stream of [c.stdout, c.stderr]) eachLine(stream, log);
      c.on('exit', (code) => {
        if (child === c) {
          child = null;
          emit({ event: 'exit', target, code });
        }
      });
      // The app writes the report once JS committed its first screen (or after 20 s); a host
      // connected to the control server says so there too.
      return new Promise<boolean>((resolve) => {
        const finish = (ok: boolean) => {
          clearInterval(poll);
          if (launch === mine) launch = null;
          resolve(ok);
        };
        const shown = (launchMs: number, extra: Record<string, any>) => {
          emit({
            event: 'shown',
            target,
            build: timing.build,
            pid: c.pid,
            ms: spawnAt - timing.saveAt + launchMs,
            buildMs: timing.buildMs,
            launchMs,
            reason: timing.reason,
            hbc: join(dir, 'app.hbc'),
            ...extra,
          });
          finish(true);
        };
        const mine = {
          build: timing.build,
          shown: (phase: string, launchMs: number) => {
            if (phase === 'hydrated') shown(launchMs, { phase });
          },
        };
        launch = mine;
        const poll = setInterval(() => {
          if (gen !== generation || c.exitCode !== null) return finish(false);
          let r: any;
          try {
            r = JSON.parse(readFileSync(report, 'utf8'));
          } catch {
            return;
          }
          const launchMs = r.hydrated_ms ?? r.first_frame_ms;
          if (r.hydrated_ms == null) {
            emit({
              event: 'notice',
              message: `${target}  build ${timing.build} started but JS did not commit a screen (see the log above)`,
            });
            return finish(false);
          }
          shown(launchMs, { report: r });
        }, 5);
      });
    },
    shown(build, phase, launchMs) {
      if (launch?.build === build) launch.shown(phase, launchMs);
    },
    close: stopChild,
  };
}

// ---------------------------------------------------------------------------------------------
// mac, ios, android: hosts that report `bake-dev shown <phase> <ms> <dir>` (BakeNativeDev)

const SHOWN_TIMEOUT_MS = 30000;
const run = promisify(execFile);

/**
 * Reads a host's report lines (`bake-dev shown|failed|console|error …`, BakeNativeDev) for one build.
 * `line(text)` feeds it (true when the line was a report line); `promise` settles once the build's
 * first screen is shown (true), the launch failed or timed out (false), or `cancel()` is called.
 * A `shown` line for another directory than this build's (`dir`, or `deviceDir` on a device)
 * means the host ignored the bundle bake dev passed: that fails too. `shown(build, …)` is the same
 * report over the control connection, which names the build.
 */
function shownWatch(
  target: string,
  dir: string,
  timing: DevTiming,
  startAt: number,
  emit: EmitFn,
  extra: ShownWatchExtra = {},
): ShownWatch {
  let settle!: (ok: boolean) => void;
  const promise = new Promise<boolean>((resolve) => (settle = resolve));
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    settle(ok);
  };
  const timer = setTimeout(() => {
    emit({
      event: 'notice',
      message: `${target}  build ${timing.build} started but did not report its first screen within ${SHOWN_TIMEOUT_MS / 1000} s (a debug build whose host calls BakeNativeDev?)`,
    });
    finish(false);
  }, SHOWN_TIMEOUT_MS);
  const shown = (phase: string, appMs: number | undefined) => {
    const now = performance.now();
    emit({
      event: 'shown',
      target,
      build: timing.build,
      ms: now - timing.saveAt,
      buildMs: timing.buildMs,
      launchMs: now - startAt,
      restart: extra.restart,
      reason: timing.reason,
      phase,
      appMs,
      ...extra.event,
    });
    finish(true);
  };
  return {
    promise,
    get done() {
      return done;
    },
    cancel: () => finish(false),
    shown(build, phase, appMs) {
      if (!done && build === timing.build) shown(phase, appMs);
    },
    line(text: string): boolean {
      const m =
        text.match(/bake-dev (shown|failed|console|error) ?(.*)$/) ??
        text.match(/BakeNativeDev\(\s*\d+\): (shown|failed|console|error) ?(.*)$/);
      if (!m) return false;
      const [, kind, rest] = m;
      if (kind === 'console' || kind === 'error') {
        if (rest.includes(DEV_EVENT_PREFIX)) return true;
        emit({ event: 'log', target, line: kind === 'error' ? `error: ${rest}` : rest });
        return true;
      }
      if (done) return true;
      if (kind === 'shown') {
        const [, phase, appMs, shownDir] =
          rest.match(/^(\S+) (-?\d+) (.*)$/) ?? ([null, '', null, rest] as [null, string, null, string]);
        if (shownDir !== extra.deviceDir && resolve(shownDir) !== resolve(dir)) {
          emit({
            event: 'notice',
            message: `${target}  the app shows ${shownDir}, not build ${timing.build}: it did not load the bundle bake dev passed`,
          });
          finish(false);
          return true;
        }
        shown(phase, appMs == null ? undefined : Number(appMs));
      } else {
        emit({ event: 'notice', message: `${target}  build ${timing.build} failed to launch: ${rest}` });
        finish(false);
      }
      return true;
    },
  };
}

/** Calls `fn` with each line of `stream`. */
function eachLine(stream: Readable, fn: (line: string) => void): void {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    const parts = (rest + chunk).split(/\r?\n/);
    rest = parts.pop()!;
    for (const l of parts) if (l) fn(l);
  });
}

// mac ------------------------------------------------------------------------------------------

/** The Mac host binary: --host (a binary or a .app), $BAKE_MAC_HOST, checkout bakenative-app / MacApp, or @bake-native/toolchain-darwin-arm64. */
export function macHost(opts: { host?: string }): string {
  const binary = (p: string | undefined): string | undefined => {
    if (!p || !p.endsWith('.app')) return p;
    const plist = join(p, 'Contents/Info.plist');
    const exe = existsSync(plist)
      ? readFileSync(plist, 'utf8').match(/<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/)?.[1]
      : null;
    return join(p, 'Contents/MacOS', exe ?? basename(p, '.app'));
  };
  if (opts.host) {
    const resolved = binary(opts.host);
    if (!resolved || !existsSync(resolved)) {
      throw new Error(`Mac host executable not found: ${resolved ?? opts.host}`);
    }
    return resolved;
  }
  const checkout = existsSync(join(repo, 'native/rust/Cargo.toml'));
  const packaged = (() => {
    const bin = packagedTool('bakenative-app');
    if (!bin) return undefined;
    const isStaging = checkout && resolve(bin).toLowerCase().startsWith(join(repo, 'packages').toLowerCase());
    return isStaging ? undefined : bin;
  })();
  const candidates = [
    binary(process.env.BAKE_MAC_HOST),
    ...(checkout
      ? [join(repo, 'native/rust/target/release/bakenative-app'), join(repo, 'examples/mac/.build/debug/MacApp')]
      : []),
    packaged,
  ].filter((p): p is string => Boolean(p));
  const exe = candidates.find((p) => existsSync(p));
  if (!exe)
    throw new Error(
      checkout
        ? `no Mac host: pass --host <binary or .app> (or set BAKE_MAC_HOST), or build bakenative-app (\`cargo build --release --manifest-path native/rust/Cargo.toml -p bake-host-gpui --bin bakenative-app\`). Looked at:\n  ${candidates.join('\n  ')}`
        : 'no Mac host: @bake-native/toolchain-darwin-arm64 (an optional dependency of bake-native) is not installed. Reinstall bake-native with optional dependencies, or pass --host <binary or .app> (or set BAKE_MAC_HOST).',
    );
  return exe;
}

function macRunner(
  opts: DevOptions,
  emit: EmitFn,
  address: string | undefined,
  log: (line: string) => void,
): DevRunner {
  if (process.platform !== 'darwin') throw new Error('bake dev --target mac runs on macOS');
  const exe = macHost(opts);
  emit({ event: 'notice', message: `mac      host ${exe}` });
  let child: ChildProcess | null = null;
  let watch: ShownWatch | null = null;

  function stopChild(): Promise<void> {
    const c = child;
    child = null;
    if (!c || c.exitCode !== null || c.signalCode !== null) return Promise.resolve();
    return new Promise<void>((done) => {
      const kill = setTimeout(() => c.kill('SIGKILL'), 2000);
      c.once('exit', () => {
        clearTimeout(kill);
        done();
      });
      c.kill('SIGTERM');
    });
  }

  return {
    async load(dir: string, timing: DevTiming) {
      watch?.cancel();
      await stopChild();
      const startAt = performance.now();
      const { args, env } = desktopLaunch(dir, timing, address);
      const c = spawn(exe, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
      child = c;
      const w = (watch = shownWatch('mac', dir, timing, startAt, emit, { restart: 'restart', event: { pid: c.pid } }));
      emit({ event: 'launch', target: 'mac', build: timing.build, pid: c.pid });
      for (const stream of [c.stdout, c.stderr])
        eachLine(stream, (l) => {
          if (!w.line(l)) log(l);
        });
      c.on('exit', (code, signal) => {
        if (child !== c) return;
        child = null;
        emit({ event: 'exit', target: 'mac', code: code ?? signal });
        w.cancel();
      });
      return w.promise;
    },
    shown: (build, phase, appMs) => watch?.shown(build, phase, appMs),
    async close() {
      watch?.cancel();
      await stopChild();
    },
  };
}

// ios ------------------------------------------------------------------------------------------

async function iosRunner(opts: DevOptions, emit: EmitFn, address: string | undefined): Promise<DevRunner> {
  if (process.platform !== 'darwin') throw new Error('bake dev --target ios runs on macOS (the iOS simulator)');
  if (opts.iosDevice) {
    const reload = iosDeviceReload(opts.iosDevice, opts.bundleId, (...args) => run('xcrun', ['devicectl', ...args]));
    emit({ event: 'notice', message: `ios      ${opts.bundleId} on ${opts.iosDevice} (relaunch on save)` });
    return {
      async load(dir, timing) {
        try {
          await reload(dir);
          emit({ event: 'launch', target: 'ios', build: timing.build, device: opts.iosDevice });
          return true;
        } catch (e: any) {
          emit({ event: 'notice', message: `ios      devicectl failed: ${(e.stderr || e.message).trim()}` });
          return false;
        }
      },
      async close() {},
    };
  }
  const simctl = (...args: string[]) => run('xcrun', ['simctl', ...args], { maxBuffer: 64 << 20 });
  const sim = pickSimulator(JSON.parse((await simctl('list', 'devices', '-j')).stdout).devices, opts.udid);
  const id = opts.bundleId;
  if (opts.iosHost) {
    const t0 = performance.now();
    await simctl('install', sim.udid, opts.iosHost);
    emit({ event: 'notice', message: `ios      installed ${opts.iosHost} (${Math.round(performance.now() - t0)} ms)` });
  }
  // The app's stderr goes to a file in its data container (the simulator writes there; it may not
  // be allowed to write in the project).
  let data: string;
  try {
    data = (await simctl('get_app_container', sim.udid, id, 'data')).stdout.trim();
  } catch {
    throw new Error(
      `${id} is not installed on ${sim.name} (${sim.udid}): pass --ios-host <App.app> (a debug simulator build whose host calls BakeNativeDev), or --bundle-id <id>`,
    );
  }
  const logs = join(data, 'tmp/bake-dev');
  rmSync(logs, { recursive: true, force: true });
  mkdirSync(logs, { recursive: true });
  emit({ event: 'notice', message: `ios      ${id} on ${sim.name} (${sim.runtime}, ${sim.udid})` });
  let gen = 0;
  let watch: ShownWatch | null = null;
  let poll: ReturnType<typeof setInterval> | undefined;

  return {
    async load(dir: string, timing: DevTiming) {
      const g = ++gen;
      watch?.cancel();
      clearInterval(poll);
      if (g > 1) rmSync(join(logs, `${g - 1}.log`), { force: true });
      const log = join(logs, `${g}.log`);
      const startAt = performance.now();
      const w = (watch = shownWatch('ios', dir, timing, startAt, emit, {
        restart: 'relaunch',
        event: { udid: sim.udid },
      }));
      try {
        await run(
          'xcrun',
          ['simctl', 'launch', '--terminate-running-process', `--stderr=${log}`, `--stdout=${log}`, sim.udid, id],
          {
            env: {
              ...process.env,
              SIMCTL_CHILD_BAKE_BUNDLE: resolve(dir),
              // The simulator shares the Mac's loopback interface.
              ...(address && {
                SIMCTL_CHILD_BAKE_DEV_SERVER: address,
                SIMCTL_CHILD_BAKE_DEV_BUILD: String(timing.build),
              }),
            },
          },
        );
      } catch (e: any) {
        emit({ event: 'notice', message: `ios      simctl launch failed: ${(e.stderr || e.message).trim()}` });
        w.cancel();
        return w.promise;
      }
      // The app's stderr goes to `log`: read what is new every few ms.
      let offset = 0;
      let rest = '';
      poll = setInterval(() => {
        if (g !== gen || w.done) {
          clearInterval(poll);
          return;
        }
        let text: string;
        try {
          text = readFileSync(log, 'utf8');
        } catch {
          return;
        }
        if (text.length <= offset) return;
        const parts = (rest + text.slice(offset)).split(/\r?\n/);
        offset = text.length;
        rest = parts.pop()!;
        for (const l of parts) if (l) w.line(l);
      }, 5);
      return w.promise;
    },
    shown: (build, phase, appMs) => watch?.shown(build, phase, appMs),
    async close() {
      watch?.cancel();
      clearInterval(poll);
    },
  };
}

// android --------------------------------------------------------------------------------------

async function androidRunner(opts: DevOptions, emit: EmitFn, port: number | undefined): Promise<DevRunner> {
  const adbExe = androidTool('adb');
  const serial = pickAndroid(
    adbDevices((await run(adbExe, ['devices'])).stdout),
    opts.serial ?? process.env.ANDROID_SERIAL,
  );
  const adb = (...args: string[]) => run(adbExe, ['-s', serial, ...args], { maxBuffer: 64 << 20 });
  const pkg = opts.package;
  if (!/^[A-Za-z0-9_.]+$/.test(pkg)) throw new Error(`--package ${pkg} is not a package name`);
  const component = await androidLauncher(pkg, async (...args) => (await adb(...args)).stdout).catch(() => undefined);
  if (!component)
    throw new Error(
      `${pkg} is not installed on ${serial} (or has no launcher Activity): install a debug build whose Activity calls BakeNativeDev (\`pnpm android\`), or pass --package <name>`,
    );
  try {
    await adb('shell', 'run-as', pkg, 'true');
  } catch {
    throw new Error(`${pkg} on ${serial} is not debuggable (run-as fails): bake dev needs a debug build`);
  }
  emit({ event: 'notice', message: `android  ${component} on ${serial}` });
  // The device reaches bake dev's control server through its own loopback port.
  let address: string | undefined;
  if (port)
    try {
      await adb('reverse', '--no-rebind', `tcp:${port}`, `tcp:${port}`);
      address = `127.0.0.1:${port}`;
    } catch (e: any) {
      emit({
        event: 'notice',
        message: `android  adb reverse failed (${(e.stderr || e.message).trim()}): the app is restarted on every build`,
      });
    }

  // One logcat for the session, from now on: the BakeNativeDev lines and crashes.
  const logcat = spawn(
    adbExe,
    ['-s', serial, 'logcat', '-T', '1', '-v', 'brief', 'BakeNativeDev:I', 'AndroidRuntime:E', '*:S'],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  let watch: ShownWatch | null = null;
  eachLine(logcat.stdout, (l) => {
    if (watch?.line(l)) return;
    if (/^E\/AndroidRuntime/.test(l))
      emit({ event: 'log', target: 'android', line: l.replace(/^E\/AndroidRuntime\(\s*\d+\):\s?/, '') });
  });

  // The app opens files in its own data directory: each build is pushed to /data/local/tmp and
  // copied in as the app (run-as), under files/bake-dev/<build>.
  let previous: string | null = null;
  let gen = 0;
  /** Copies the build in `dir` into the app's files. Returns its directory on the device, or null. */
  const push = async (dir: string, build: number): Promise<string | null> => {
    try {
      return await pushAndroidDevBundle(adb, pkg, dir, build);
    } catch (e: any) {
      emit({
        event: 'notice',
        message: `android  could not copy build ${build} to ${serial}: ${(e.stderr || e.message).trim()}`,
      });
      return null;
    }
  };
  /** The build `name` is the one the app has open: the one before it goes from the device. */
  const opened = (name: string) => {
    if (previous && previous !== name)
      adb('shell', 'run-as', pkg, 'rm', '-r', `files/bake-dev/${previous}`).catch(() => {});
    previous = name;
  };

  return {
    async load(dir: string, timing: DevTiming) {
      const g = ++gen;
      watch?.cancel();
      const name = String(timing.build);
      const startAt = performance.now();
      const deviceDir = await push(dir, timing.build);
      if (!deviceDir || g !== gen) return false;
      const pushMs = performance.now() - startAt;
      const w = (watch = shownWatch('android', dir, timing, startAt, emit, {
        restart: 'push + restart',
        deviceDir,
        event: { serial, pushMs },
      }));
      try {
        await adb(
          'shell',
          'am',
          'start',
          '-S',
          '-n',
          component,
          '--es',
          'bake_bundle',
          deviceDir,
          ...(address ? ['--es', 'bake_dev_server', address, '--ei', 'bake_dev_build', name] : []),
        );
      } catch (e: any) {
        emit({ event: 'notice', message: `android  am start failed: ${(e.stderr || e.message).trim()}` });
        w.cancel();
      }
      const ok = await w.promise;
      // The previous build is no longer open: drop it from the device.
      if (ok) opened(name);
      return ok;
    },
    // A connected host loads the pushed build in the running Activity.
    async place(dir: string, timing: DevTiming) {
      const name = String(timing.build);
      const deviceDir = await push(dir, timing.build);
      // The reload that follows opens it (a failed one is followed by a restart on the same build).
      if (deviceDir) opened(name);
      return deviceDir;
    },
    shown: (build, phase, appMs) => watch?.shown(build, phase, appMs),
    async close() {
      watch?.cancel();
      logcat.kill();
      if (address) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {});
    },
  };
}
