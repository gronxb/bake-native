// Native targets in `bake dev`: what the running app has, and how a round's result reaches it.

import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { errorLines } from './build-errors.ts';
import type { NativeDevResult, NativeDevState } from './build.ts';
import { createNativeCdpBridge, DEV_EVENT_PREFIX, type NativeCdpBridge, parseNativeDevEvent } from './dev-native-bridge.ts';
import { overlayClosesOn } from './dev-overlay-dismissal.ts';
import type { DevControlServer } from './dev-protocol.ts';
import { type DevErrorPayload, DevSourceMapIndex, formatSymbolicatedError, symbolicateError } from './dev-symbolicate.ts';
import type { DevToolsServer } from './devtools/cdp-server.ts';
import { openFileInEditor } from './devtools/open-editor.ts';

export interface DevTiming {
  build: number;
  saveAt: number;
  reason: string;
  buildMs: number;
}

/** What starts and restarts a native app (one per native target). */
export interface DevRunner {
  /** Starts the app on the build in `dir`, replacing the one that runs. True once its first screen is shown. */
  load(dir: string, timing: DevTiming): Promise<boolean>;
  /** The directory a connected host reads the build in `dir` from (android: a copy on the device). */
  place?(dir: string, timing: DevTiming): Promise<string | null>;
  /** A connected host said the build it was started with is on screen. */
  shown?(build: number, phase: string, ms: number): void;
  close(): Promise<void>;
}

export type EmitFn = (event: Record<string, any>) => void;

export interface NativeSession {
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
  /** Intercepts `\u0001bake:dev ` structured control lines (CDP, plugin bindings, error symbolication). */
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

export function nativeSession(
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
  /**
   * The kind of error the app's modal shows. A build error is gone once a round builds; an error
   * the app threw (a render error unmounts its tree) only once JavaScript runs again: a patch or a
   * reload, never a stylesheet alone.
   */
  let overlayKind: DevErrorPayload['kind'] | null = null;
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
    overlayKind = payload.kind;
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
      extras.devtools?.notifyTargetReloaded(target);
    },
    invalidateState() {
      state = undefined;
    },
    async showBuildError(payload) {
      overlayKind = payload.kind;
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
        extras.devtools?.notifyScriptsUpdated(target, true);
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
          if (overlayKind && overlayClosesOn(overlayKind, result.kind === 'patch' ? 'script' : 'build')) {
            overlayKind = null;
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
          overlayKind = null;
          extras.devtools?.notifyTargetReloaded(target);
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
      overlayKind = null;
      return runner.load(result.dir, timing);
    },
    dispose() {
      bridge.dispose();
      extras.devtools?.unregisterTarget(target);
    },
  };
}
