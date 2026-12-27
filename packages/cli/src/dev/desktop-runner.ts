import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { heldIntl } from '@bake-native/compiler';
import type { DevOptions } from '../../cli/dev.js';
import { desktopAppId } from '../app-id.ts';
import { toolchainDir } from '../compat.js';
import { GPUI_BUILTIN_METHODS, GPUI_BUILTIN_MODULES } from '../desktop-host-plan.ts';
import { buildDesktopIntlPlugin, resolveDesktopJsiInclude } from '../desktop-intl-build.ts';
import { desktopLaunch } from '../desktop-launch.ts';
import {
  buildDesktopModulePlugin,
  computeDesktopPluginFingerprint,
  resolveDesktopPluginUnits,
} from '../desktop-plugin-build.ts';
import type { DevRunner, DevTiming, EmitFn } from '../dev-native-session.ts';
import { repo } from '../toolchain.js';
import { macHost, windowsHost } from './desktop-hosts.ts';
import { createShownWatch, eachLine } from './shown-watch.ts';
import type { ShownWatch } from './types.ts';

const run = promisify(execFile);

export interface DesktopDevManifest {
  intl?: any;
  requires?: {
    nativeModules?: string[];
    optionalNativeModules?: string[];
    native?: Record<string, string>;
  };
}

export function readDesktopDevManifest(
  dir: string,
  readFile: (path: string, encoding: 'utf8') => string = readFileSync,
): DesktopDevManifest {
  try {
    return JSON.parse(readFile(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Computes which referenced native modules require standalone desktop plugins:
 * custom modules plus any builtin module extended with a non-builtin method in `requires.native`.
 */
export function selectDesktopReferencedModules(manifest: DesktopDevManifest): string[] {
  const extendedBuiltins = new Set<string>();
  for (const key of Object.keys(manifest.requires?.native ?? {})) {
    const dot = key.indexOf('.');
    if (dot <= 0) continue;
    const modName = key.slice(0, dot);
    const member = key.slice(dot + 1);
    const builtinMembers = GPUI_BUILTIN_METHODS[modName];
    if (builtinMembers && !builtinMembers.has(member)) extendedBuiltins.add(modName);
  }
  return [
    ...new Set([
      ...(manifest.requires?.nativeModules ?? []),
      ...(manifest.requires?.optionalNativeModules ?? []),
      ...extendedBuiltins,
    ]),
  ].filter((m) => !GPUI_BUILTIN_MODULES.has(m) || extendedBuiltins.has(m));
}

/** Stable key identifying the active desktop host configuration (plugin modules, fingerprint, and Intl plan). */
export function computeDesktopHostKey(state: {
  pluginModules: string[];
  pluginFp: string | null;
  intl: unknown;
}): string {
  return JSON.stringify(state);
}

// Prebuilt GPUI loads app native module plugins (`.dylib` / `.dll`) and dynamic Intl libraries
// without recompiling the host. A changed plugin or Intl plan restarts the process, while ordinary
// JS/CSS edits keep using the hot-reload control connection.
export function desktopRunner(
  target: 'windows' | 'mac',
  opts: DevOptions,
  emit: EmitFn,
  address: string | undefined,
  log: (line: string) => void,
): DevRunner {
  const win = target === 'windows';
  if (win && process.platform !== 'win32') throw new Error('bake dev --target windows runs on Windows');
  if (!win && process.platform !== 'darwin') throw new Error('bake dev --target mac runs on macOS');
  const normal = (extraEnv?: Record<string, string | undefined>) =>
    win
      ? gpuiRunner(target, windowsHost(opts), emit, address, log, opts.appName, extraEnv)
      : macRunner(opts, emit, address, log, extraEnv);
  if (opts.host && !opts.managedPlugins) return normal();
  const appId = desktopAppId(target, opts.appIds, opts.root);

  const resolveState = (dir: string) => {
    const manifest = readDesktopDevManifest(dir);
    const referenced = selectDesktopReferencedModules(manifest);
    const pluginRes = referenced.length
      ? resolveDesktopPluginUnits(opts.root, target, referenced)
      : { units: [], unsupported: [] };
    const pluginModules = pluginRes.units.map((u) => u.module);
    const unsupportedModules = pluginRes.unsupported;
    const pluginFp = pluginModules.length
      ? computeDesktopPluginFingerprint({ root: opts.root, target, appId, selectedModules: pluginModules })
      : null;
    // The host does not depend on which of its APIs the code calls.
    const intl = manifest.intl ? heldIntl(manifest.intl) : null;
    return { manifest, pluginModules, unsupportedModules, pluginFp, intl };
  };

  let active: DevRunner | undefined;
  let currentKey: string | undefined;
  let loadGen = 0;

  const computeKey = (dir: string) => {
    const { pluginModules, pluginFp, intl } = resolveState(dir);
    return computeDesktopHostKey({ pluginModules, pluginFp, intl });
  };

  return {
    async load(dir, timing) {
      const gen = ++loadGen;
      try {
        const { pluginModules, unsupportedModules, pluginFp, intl } = resolveState(dir);
        const nextKey = computeDesktopHostKey({ pluginModules, pluginFp, intl });
        if (!active || currentKey !== nextKey) {
          // Close the previous host BEFORE rebuilding plugins so Windows releases any DLL file lock.
          const prev = active;
          active = undefined;
          await prev?.close();
          if (gen !== loadGen) return false;

          let host: DevRunner;
          const extraEnv: Record<string, string | undefined> = {};

          for (const u of unsupportedModules) {
            emit({
              event: 'notice',
              message: `${target}  skipping standalone plugin for ${u.module} (${u.reason}); pass --bakenative for a source build`,
            });
          }

          if (pluginModules.length > 0) {
            emit({
              event: 'notice',
              message: `${target}  building desktop native module plugin (${pluginModules.join(', ')})`,
            });
            const built = buildDesktopModulePlugin({
              root: opts.root,
              target,
              appId,
              selectedModules: pluginModules,
            });
            if (built) extraEnv.BAKE_DESKTOP_PLUGINS = built.pluginPath;
          } else if (opts.managedPlugins) {
            // Suppress any stale initial packaged plugin if all custom module calls were removed during watch.
            extraEnv.BAKE_DESKTOP_PLUGINS = '';
          }

          if (!intl) {
            host = normal(extraEnv);
          } else {
            const jsiInclude =
              target === 'mac' && process.arch === 'arm64'
                ? resolveDesktopJsiInclude({
                    toolchainDir: toolchainDir(),
                    repoCheckout: existsSync(join(repo, 'native/rust/Cargo.toml')) ? repo : null,
                  })
                : null;
            if (target === 'mac' && jsiInclude) {
              emit({ event: 'notice', message: `${target}  building dynamic FormatJS Intl library` });
              const builtIntl = await buildDesktopIntlPlugin({
                root: opts.root,
                target,
                plan: intl,
                jsiInclude,
              });
              if (gen !== loadGen) return false;
              extraEnv.BAKE_APP_INTL_LIB = builtIntl.libPath;
              host = normal(extraEnv);
            } else {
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
              if (gen !== loadGen) return false;
              const exe = join(targetDir, 'release', win ? 'bakenative-app.exe' : 'bakenative-app');
              host = gpuiRunner(
                target,
                win ? windowsHost({ root: opts.root, host: exe }) : exe,
                emit,
                address,
                log,
                opts.appName,
                extraEnv,
              );
            }
          }
          if (gen !== loadGen) {
            await host.close();
            return false;
          }
          active = host;
          currentKey = nextKey;
        }
        return await active.load(dir, timing);
      } catch (err: any) {
        emit({
          event: 'notice',
          message: `${target}  desktop host/plugin build failed: ${err?.message ?? String(err)}`,
        });
        return false;
      }
    },
    async place(dir) {
      try {
        return currentKey === computeKey(dir) ? resolve(dir) : null;
      } catch {
        return null;
      }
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
  title: string | undefined,
  extraEnv?: Record<string, string | undefined>,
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
      const { args, env } = desktopLaunch({ dir, build: timing.build, address, title, env: process.env, extraEnv });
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
      return new Promise<boolean>((resolveLoad) => {
        const finish = (ok: boolean) => {
          clearInterval(poll);
          if (launch === mine) launch = null;
          resolveLoad(ok);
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

function macRunner(
  opts: DevOptions,
  emit: EmitFn,
  address: string | undefined,
  log: (line: string) => void,
  extraEnv?: Record<string, string | undefined>,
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
      const { args, env } = desktopLaunch({
        dir,
        build: timing.build,
        address,
        title: opts.appName,
        env: process.env,
        extraEnv,
      });
      const c = spawn(exe, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
      child = c;
      const w = (watch = createShownWatch('mac', dir, timing, startAt, emit, {
        restart: 'restart',
        event: { pid: c.pid },
      }));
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
