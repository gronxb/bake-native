import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { DevOptions } from '../../cli/dev.js';
import { buildNativeDev, buildTargets, type NativeDevResult, type Preflight, preflight } from '../build.ts';
import { namesIn } from '../build-checks.ts';
import { errorLines, failureResult } from '../build-errors.ts';
import { pruneDevBuilds } from '../dev-builds.ts';
import type { DevTiming, EmitFn, NativeSession } from '../dev-native-session.ts';
import { buildErrorPayload } from '../dev-symbolicate.ts';
import type { DevToolsServer } from '../devtools/cdp-server.ts';
import { type ErrorStore, shouldAutoOpenDevTools, shouldClearLastErrorAfterRound } from './session-controls.ts';
import type { PendingChange, RoundResult, WebRunner } from './types.ts';

/** Picks which targets run through the per-target HMR/dev step (in `--once`, only web steps; natives use `buildTargets`). */
export function selectSteppedTargets(targets: readonly string[], once: boolean): string[] {
  return once ? targets.filter((t) => t === 'web') : [...targets];
}

/** Builds the per-round options object passed to `preflight`, `buildNativeDev`, and `buildTargets`. */
export function buildRoundOptions(
  opts: DevOptions,
  out: string,
  change: PendingChange,
  devtools: Pick<DevToolsServer, 'nativeDevPreamble' | 'devOnlyModulePatterns'> | null,
) {
  return {
    ...opts,
    out,
    bake: false,
    viewport: opts.viewport ?? '800x600',
    json: true,
    changedFiles: change.files,
    structural: change.structural,
    ...(devtools
      ? {
          devPreamble: devtools.nativeDevPreamble(),
          devOnlyModulePatterns: devtools.devOnlyModulePatterns(),
        }
      : {}),
  };
}

/** Formats a successful `buildNativeDev` result into its round summary entry. */
export function summarizeNativeDevResult(result: NativeDevResult, ms: number): RoundResult {
  return {
    ok: true,
    ms,
    kind: result.kind,
    warnings: result.warnings,
    dir: result.kind === 'full' ? result.dir : result.state.dir,
    ...(result.kind === 'patch' && { modules: result.modules, hbcBytes: result.hbc.length }),
  };
}

export interface DevRoundRunnerContext {
  opts: DevOptions;
  targets: readonly string[];
  natives: readonly string[];
  emit: EmitFn;
  web: WebRunner | null;
  sessions: Record<string, NativeSession>;
  devtools: DevToolsServer | null;
  errorStore: ErrorStore;
  restoreNodeEnv: () => void;
  openDevToolsForUser: () => Promise<void>;
}

export interface DevRoundRunnerDeps {
  env?: Record<string, string | undefined>;
  now?: () => number;
  preflight?: typeof preflight;
  buildNativeDev?: typeof buildNativeDev;
  buildTargets?: typeof buildTargets;
  pruneDevBuilds?: typeof pruneDevBuilds;
}

export interface DevRoundRunner {
  runRound(change: PendingChange): Promise<boolean>;
  resetPreflightCache(): void;
  currentBuild(): number;
  settledOnce(): Promise<boolean>[];
}

/** Executes one build-and-show round across web and native targets and manages preflight cache + build pruning. */
export function createDevRoundRunner(ctx: DevRoundRunnerContext, deps: DevRoundRunnerDeps = {}): DevRoundRunner {
  const { opts, targets, natives, emit, web, sessions, devtools, errorStore, restoreNodeEnv, openDevToolsForUser } =
    ctx;
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => performance.now());
  const runPreflight = deps.preflight ?? preflight;
  const runBuildNativeDev = deps.buildNativeDev ?? buildNativeDev;
  const runBuildTargets = deps.buildTargets ?? buildTargets;
  const runPruneDevBuilds = deps.pruneDevBuilds ?? pruneDevBuilds;

  let build = 0;
  let cachedPreflight: Preflight | null = null;
  let devtoolsAutoOpened = false;
  const settled: Promise<boolean>[] = [];

  return {
    currentBuild: () => build,
    settledOnce: () => settled,
    resetPreflightCache() {
      cachedPreflight = null;
    },
    async runRound(change: PendingChange): Promise<boolean> {
      const n = ++build;
      const out = join(opts.out, String(n));
      const t0 = now();
      const roundOpts = buildRoundOptions(opts, out, change, devtools);
      const summary: Record<string, RoundResult> = {};
      const diagnostics: string[] = [];
      /** What shows each target's good result, once the round's `build` event is out: `shown`
       *  settles when it is on screen, `given` when the running page or app has it. */
      const show: Record<string, (timing: DevTiming) => { shown: Promise<boolean>; given: Promise<unknown> }> = {};
      // The targets this round builds one by one: the web target (its dev server), and the native
      // targets of a watching session (HMR modules).
      const stepped = selectSteppedTargets(targets, opts.once);
      let aot: any;
      let aotText: string | undefined;
      // The error of the first screen stands beside the targets, unless one of them says it.
      let firstScreen: string[] = [];
      const said = new Set<string>();
      const nameOf = namesIn(opts.root);
      let ofNatives: string[] = [];
      if (stepped.length) {
        const pre = await runPreflight({ ...roundOpts, targets: stepped }, cachedPreflight);
        if (pre.report.ok) cachedPreflight = pre;
        diagnostics.push(...pre.report.diagnostics);
        if (pre.report.aot?.warnings) {
          aot = pre.report.aot;
          aotText = pre.report.aotText;
        }
        if (!pre.report.ok) {
          web?.hold(change);
          for (const t of stepped) summary[t] = pre.report.targets[t] ?? { ok: false, ms: 0, diagnostics: [] };
        } else {
          await Promise.all(
            stepped.map(async (t) => {
              const started = now();
              try {
                if (t === 'web') {
                  summary.web = await web!.build(n, change, pre);
                  if (!summary.web.ok) for (const line of summary.web.diagnostics ?? []) said.add(line);
                  if (summary.web.ok) show.web = (timing) => web!.show(timing);
                  return;
                }
                const session = sessions[t];
                const full = () =>
                  runBuildNativeDev(roundOpts, t, undefined, pre) as Promise<NativeDevResult & { kind: 'full' }>;
                const result = await runBuildNativeDev(roundOpts, t, session.prev(), pre);
                summary[t] = summarizeNativeDevResult(result, now() - started);
                show[t] = (timing) => {
                  // An update of a running app is quick, and the next round builds on what it left.
                  // A started app reports its first screen in its own time.
                  const connected = session.connected();
                  const shown = session.show(result, timing, full);
                  // devicectl copies are serialized so a save cannot delete a bundle in transit.
                  return { shown, given: connected || opts.iosDevice ? shown : Promise.resolve() };
                };
              } catch (e: any) {
                summary[t] = failureResult(e, now() - started);
                for (const line of errorLines(e, nameOf)) said.add(line);
              }
            }),
          );
          if (pre.firstScreenError) firstScreen = errorLines(pre.firstScreenError, nameOf);
        }
      }
      if (opts.once && natives.length) {
        restoreNodeEnv();
        let report;
        try {
          report = await runBuildTargets({ ...roundOpts, targets: natives }, undefined, said);
        } finally {
          env.NODE_ENV = 'development';
        }
        ofNatives = report.diagnostics;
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
      diagnostics.push(...new Set([...firstScreen.filter((line) => !said.has(line)), ...ofNatives]));
      const done = now();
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
          errorStore.recordLastError(payload);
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
          errorStore.recordLastError(payload);
        }
      }
      await Promise.all(given);
      if (shouldClearLastErrorAfterRound(ok, errorStore.getLastError())) {
        errorStore.clearLastError();
      }
      if (
        ok &&
        !devtoolsAutoOpened &&
        shouldAutoOpenDevTools({
          openDevtools: opts.openDevtools,
          hasDevtools: Boolean(devtools),
          once: opts.once,
          json: opts.json,
          ci: env.CI,
        })
      ) {
        devtoolsAutoOpened = true;
        void openDevToolsForUser();
      }
      runPruneDevBuilds(
        out,
        Object.values(sessions).map((session) => session.dir()),
      );
      return ok;
    },
  };
}
