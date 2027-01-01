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
import { mkdirSync, rmSync, statSync, watch } from 'node:fs';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { DevOptions } from '../cli/dev.js';
import { type DevRunner, type NativeSession, nativeSession } from './dev-native-session.ts';
import { type DevControlServer, devControlServer } from './dev-protocol.ts';
import { devReporter } from './dev-report.ts';
import {
  formatShortcutsHelp,
  formatShortcutsHint,
  type ShortcutController,
  startDevShortcuts,
} from './dev-shortcuts.ts';
import { createDevToolsServer, type DevToolsServer } from './devtools/cdp-server.ts';
import { openDefaultBrowser } from './devtools/chrome-launcher.ts';
import { androidRunner } from './dev/android-runner.ts';
import { desktopRunner } from './dev/desktop-runner.ts';
import { iosRunner } from './dev/ios-runner.ts';
import { createDevRoundRunner } from './dev/round.ts';
import { createErrorStore, dispatchControlFrame, openDevToolsForSession } from './dev/session-controls.ts';
import type { PendingChange, WebRunner } from './dev/types.ts';
import {
  classifyWatchedFile,
  createDebounce,
  createSaveFilter,
  isDarwinRootDirNoise,
  isStaleWatchCtime,
  mergePendingChange,
  watchedChange,
  watchedFiles,
} from './dev/watch.ts';
import { createWebRunner } from './dev/web-runner.ts';

export { macHost, windowsHost } from './dev/desktop-hosts.ts';
export { watchedChange } from './dev/watch.ts';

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

  const errorStore = createErrorStore({
    root: opts.root,
    getDevtools: () => devtools,
    emit,
  });

  const openDevToolsForUser = () =>
    openDevToolsForSession({
      devtools,
      webUrl: web?.url,
      hasNatives: natives.length > 0,
      emit,
    });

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
        targets: opts.targets,
        plugins: opts.plugins,
        onReloadRequest: () => triggerManualReload(),
      });
    }
    if (targets.includes('web')) {
      web = await createWebRunner(opts, emit, devtools, (payload) => errorStore.recordLastError(payload));
    }
    // The control server of the native hosts: one for the session, each host says which it is.
    if (natives.length && !opts.once && !opts.iosDevice) {
      control = await devControlServer({
        connected(host) {
          sessions[host.platform]?.hello(host.build);
          emit({
            event: 'notice',
            message: `${host.platform.padEnd(8)} connected (build ${host.build}): saved changes update the running app`,
          });
        },
        frame(host, header) {
          dispatchControlFrame(host, header, { sessions, runners });
        },
      });
    }
    const address = control?.address;
    for (const target of ['windows', 'mac'] as const) {
      if (targets.includes(target)) {
        runners[target] = desktopRunner(target, opts, emit, address, (l) => {
          if (!sessions[target].handleBridgeLine(l, 'output')) sessions[target].log(l);
        });
      }
    }
    if (targets.includes('ios')) runners.ios = await iosRunner(opts, emit, address);
    if (targets.includes('android')) runners.android = await androidRunner(opts, emit, control?.port);
    for (const t of natives) {
      sessions[t] = nativeSession(t, runners[t], control, emit, {
        root: opts.root,
        devtools,
        onReloadRequest: () => triggerManualReload(),
        onError: (payload) => errorStore.recordLastError(payload),
        onClearError: () => errorStore.clearLastError(),
        onCopyForAgent: (text) => errorStore.copyErrorPromptForAgent(text),
      });
    }
    // Emit after targets are registered so cdpUrl/devtoolsFrontendUrl point to the active target.
    if (devtools) {
      emit({
        event: 'devtools',
        url: devtools.baseUrl,
        cdpUrl: devtools.wsDebuggerUrl(),
        devtoolsFrontendUrl: devtools.devtoolsFrontendUrl(),
        port: devtools.port,
        plugins: [...devtools.pluginNames],
      });
    }
  } catch (error) {
    await closeAll();
    throw error;
  }

  const rounds = createDevRoundRunner({
    opts,
    targets,
    natives,
    emit,
    web,
    sessions,
    devtools,
    errorStore,
    restoreNodeEnv,
    openDevToolsForUser,
  });

  let pending: PendingChange | null = null;
  let building = false;
  let reloadRequested = false;
  let desktopPluginInvalidated = false;
  const schedule = createDebounce(() => void kick(), opts.debounce);

  async function kick() {
    if (building || !pending) return;
    building = true;
    const change = pending;
    pending = null;
    if (reloadRequested) {
      reloadRequested = false;
      desktopPluginInvalidated = false;
      rounds.resetPreflightCache();
      web?.reload();
      for (const s of Object.values(sessions)) s.invalidateState();
    } else if (desktopPluginInvalidated) {
      desktopPluginInvalidated = false;
      for (const dt of ['mac', 'windows'] as const) {
        if (opts.targets.includes(dt)) sessions[dt]?.invalidateState();
      }
    }
    let ok = false;
    try {
      ok = await rounds.runRound(change);
    } catch (e: any) {
      emit({
        event: 'build',
        build: rounds.currentBuild(),
        ok: false,
        ms: 0,
        targets: {},
        diagnostics: [e?.message ?? String(e)],
        files: change.files,
      });
    }
    building = false;
    if (opts.once) {
      const shown = ok ? await Promise.all(rounds.settledOnce()) : [false];
      await closeAll();
      process.exit(ok && shown.every(Boolean) ? 0 : 1);
    }
    if (pending) schedule();
  }

  function changed(files: string[], structural: boolean) {
    pending = mergePendingChange(pending, files, structural, performance.now());
    schedule();
  }

  // FSEvents can replay writes made just before the watcher starts. Use ctime rather than
  // mtime so a replacement that preserves the file's modification time still reloads.
  const watchStartedAt = process.platform === 'darwin' ? performance.timeOrigin + performance.now() : 0;
  // The files there are: a change of one is an edit, a path that appears or goes is a new or
  // deleted file (an editor's atomic save renames a file that was there).
  const known = opts.once ? new Set<string>() : watchedFiles(opts.root);
  const saves = createSaveFilter();
  const watcher = opts.once
    ? null
    : watch(opts.root, { recursive: true }, (type, filename) => {
        const rel = filename ? String(filename) : '';
        if (!watchedChange(rel)) return;
        const file = rel.replaceAll('\\', '/');
        let exists = true;
        try {
          const stat = statSync(join(opts.root, rel), { bigint: true });
          if (stat.isDirectory()) {
            // It can be away and back before this is read. Windows reports `change` for each save in a folder.
            if (type === 'rename') saves.forget(file);
            return;
          }
          if (isStaleWatchCtime(Number(stat.ctimeNs) / 1e6, watchStartedAt)) return;
          if (saves.isRepeat(file, stat)) return;
        } catch (error: any) {
          // macOS also reports the watched directory's name as a change within itself.
          // A removal reports rename and still counts, even when the path no longer exists.
          if (
            isDarwinRootDirNoise({
              watchStartedAt,
              errorCode: error?.code,
              eventType: type,
              rel,
              rootBasename: basename(opts.root),
            })
          ) {
            return;
          }
          exists = false;
          saves.forget(file);
        }
        const kind = classifyWatchedFile(file, {
          targets: opts.targets,
          hasExplicitHost: Boolean(opts.host),
          managedPlugins: Boolean(opts.managedPlugins),
        });
        if (kind === 'desktop-native-plugin') {
          // Defer state invalidation to kick() so an in-flight round finishing cannot clobber it.
          desktopPluginInvalidated = true;
          emit({
            event: 'notice',
            message: `${file} changed: rebuilding desktop native module plugin and restarting host`,
          });
          changed([file], true);
          return;
        }
        if (kind === 'native-source' && !web?.isImported(file)) {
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
    });
    shortcuts = startDevShortcuts({
      reload: () => triggerManualReload(),
      openDevTools: () => openDevToolsForUser(),
      copyErrorForAgent: () => errorStore.copyErrorPromptForAgent(),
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
