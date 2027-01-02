import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test, vi } from 'vitest';
import type { DevOptions } from '../../cli/dev.js';
import type { NativeDevResult, Preflight } from '../build.ts';
import type { NativeSession } from '../dev-native-session.ts';
import type { DevErrorPayload } from '../dev-symbolicate.ts';
import type { DevToolsServer } from '../devtools/cdp-server.ts';
import { buildRoundOptions, createDevRoundRunner, selectSteppedTargets, summarizeNativeDevResult } from './round.ts';
import type { ErrorStore } from './session-controls.ts';
import type { WebRunner } from './types.ts';

function makeBaseOpts(overrides: Partial<DevOptions> = {}): DevOptions {
  return {
    root: '/virtual/app',
    out: '/virtual/app/.bake/dev',
    targets: ['web', 'mac'],
    port: 5180,
    open: false,
    openDevtools: true,
    debounce: 20,
    json: false,
    once: false,
    bundleId: 'com.example.app',
    package: 'com.example.app',
    ...overrides,
  } as unknown as DevOptions;
}

function makeFakeErrorStore(): ErrorStore & { recorded: DevErrorPayload[]; cleared: number } {
  let last: DevErrorPayload | null = null;
  const recorded: DevErrorPayload[] = [];
  let cleared = 0;
  return {
    recorded,
    get cleared() {
      return cleared;
    },
    getLastError: () => last,
    recordLastError(payload) {
      last = payload;
      recorded.push(payload);
    },
    clearLastError() {
      last = null;
      cleared++;
    },
    copyErrorPromptForAgent() {},
  };
}

describe('round pure helpers', () => {
  test('selectSteppedTargets runs all targets in watch mode and only web in --once mode', () => {
    assert.deepEqual(selectSteppedTargets(['web', 'mac', 'ios'], false), ['web', 'mac', 'ios']);
    assert.deepEqual(selectSteppedTargets(['web', 'mac', 'ios'], true), ['web']);
    assert.deepEqual(selectSteppedTargets(['mac', 'ios'], true), []);
  });

  test('buildRoundOptions sets defaults and attaches DevTools preamble only when present', () => {
    const baseOpts = makeBaseOpts();
    const change = { at: 10, reason: 'save', files: ['src/App.tsx'], structural: true };

    const plain = buildRoundOptions(baseOpts, '/virtual/app/.bake/dev/1', change, null);
    assert.equal(plain.out, '/virtual/app/.bake/dev/1');
    assert.equal(plain.bake, false);
    assert.equal(plain.viewport, '800x600');
    assert.equal(plain.json, true);
    assert.deepEqual(plain.changedFiles, ['src/App.tsx']);
    assert.equal(plain.structural, true);
    assert.equal('devPreamble' in plain, false);

    const withDt = buildRoundOptions(makeBaseOpts({ viewport: '393x852' }), '/virtual/app/.bake/dev/2', change, {
      nativeDevPreamble: () => 'globalThis.__DEV_PREAMBLE__ = true;',
      devOnlyModulePatterns: () => [/^@devtools\//],
    });
    assert.equal(withDt.viewport, '393x852');
    assert.equal(withDt.devPreamble, 'globalThis.__DEV_PREAMBLE__ = true;');
    assert.deepEqual(withDt.devOnlyModulePatterns, [/^@devtools\//]);
  });

  test('summarizeNativeDevResult formats full, css, and patch results', () => {
    const full = {
      kind: 'full',
      dir: '/out/1/mac',
      warnings: ['w1'],
      state: { target: 'mac', modules: new Map(), css: '', base: '', dir: '/out/1/mac' },
    } as unknown as NativeDevResult;
    assert.deepEqual(summarizeNativeDevResult(full, 12.5), {
      ok: true,
      ms: 12.5,
      kind: 'full',
      warnings: ['w1'],
      dir: '/out/1/mac',
    });

    const patch = {
      kind: 'patch',
      hbc: new Uint8Array([1, 2, 3, 4]),
      modules: ['src/App.tsx'],
      warnings: [],
      state: { target: 'mac', modules: new Map(), css: '', base: '', dir: '/out/1/mac' },
    } as unknown as NativeDevResult;
    assert.deepEqual(summarizeNativeDevResult(patch, 4.2), {
      ok: true,
      ms: 4.2,
      kind: 'patch',
      warnings: [],
      dir: '/out/1/mac',
      modules: ['src/App.tsx'],
      hbcBytes: 4,
    });
  });
});

describe('createDevRoundRunner (isolated in-memory)', () => {
  test('orchestrates watch rounds, caches preflight, auto-opens DevTools once outside CI, and prunes builds', async () => {
    const opts = makeBaseOpts({ targets: ['web', 'mac'] });
    const events: Record<string, any>[] = [];
    const pruned: [string, (string | undefined)[]][] = [];
    const preflightCalls: (Preflight | null)[] = [];
    const openDevToolsForUser = vi.fn(async () => {});
    const errorStore = makeFakeErrorStore();
    errorStore.recordLastError({
      kind: 'build',
      title: 'prev',
      message: 'prev',
      target: 'web',
      frames: [],
      codeFrame: null,
      timestamp: 1,
    });

    const fakePre = { report: { ok: true, diagnostics: [], targets: {} } } as unknown as Preflight;
    const web: WebRunner = {
      url: 'http://localhost:5180/',
      isImported: vi.fn(() => false),
      hold: vi.fn(),
      build: vi.fn(async () => ({ ok: true, ms: 5 })),
      show: vi.fn(() => ({ shown: Promise.resolve(true), given: Promise.resolve() })),
      reload: vi.fn(),
      close: vi.fn(async () => {}),
    };
    const macSession = {
      prev: vi.fn(() => undefined),
      connected: vi.fn(() => true),
      dir: vi.fn(() => '/virtual/app/.bake/dev/1/mac'),
      show: vi.fn(async () => true),
      showBuildError: vi.fn(async () => {}),
    } as unknown as NativeSession;
    const devtools = {
      nativeDevPreamble: () => '',
      devOnlyModulePatterns: () => [],
      emitException: vi.fn(),
    } as unknown as DevToolsServer;

    let tick = 100;
    const runner = createDevRoundRunner(
      {
        opts,
        targets: ['web', 'mac'],
        natives: ['mac'],
        emit: (e) => events.push(e),
        web,
        sessions: { mac: macSession },
        devtools,
        errorStore,
        restoreNodeEnv: vi.fn(),
        openDevToolsForUser,
      },
      {
        env: { NODE_ENV: 'development' },
        now: () => (tick += 10),
        preflight: vi.fn(async (_o, prev) => {
          preflightCalls.push(prev ?? null);
          return fakePre;
        }),
        buildNativeDev: vi.fn(async () => ({
          kind: 'full',
          dir: '/virtual/app/.bake/dev/1/mac',
          warnings: [],
          state: { target: 'mac', modules: new Map(), css: '', base: '', dir: '/virtual/app/.bake/dev/1/mac' },
        })) as any,
        pruneDevBuilds: (out, dirs) => pruned.push([out, dirs]),
      },
    );

    const ok1 = await runner.runRound({ at: 50, reason: 'start', files: [], structural: false });
    assert.equal(ok1, true);
    assert.equal(runner.currentBuild(), 1);
    assert.equal(errorStore.cleared, 1);
    assert.equal(openDevToolsForUser.mock.calls.length, 1);
    assert.deepEqual(pruned, [[join(opts.out, '1'), ['/virtual/app/.bake/dev/1/mac']]]);

    // Second round reuses cached preflight and does not auto-open DevTools a second time.
    await runner.runRound({ at: 200, reason: 'save', files: ['src/App.tsx'], structural: false });
    assert.deepEqual(preflightCalls, [null, fakePre]);
    assert.equal(openDevToolsForUser.mock.calls.length, 1);

    // Resetting preflight cache passes null on the next round.
    runner.resetPreflightCache();
    await runner.runRound({ at: 300, reason: 'reload', files: [], structural: true });
    assert.equal(preflightCalls[2], null);
  });

  test('routes build errors to devtools, errorStore, and native session modal without clearing last error', async () => {
    const opts = makeBaseOpts({ targets: ['mac'] });
    const errorStore = makeFakeErrorStore();
    const emitException = vi.fn();
    const showBuildError = vi.fn(async () => {});
    const openDevToolsForUser = vi.fn(async () => {});
    const macSession = {
      prev: () => undefined,
      connected: () => true,
      dir: () => undefined,
      show: vi.fn(async () => true),
      showBuildError,
    } as unknown as NativeSession;
    const devtools = {
      nativeDevPreamble: () => '',
      devOnlyModulePatterns: () => [],
      emitException,
    } as unknown as DevToolsServer;

    const runner = createDevRoundRunner(
      {
        opts,
        targets: ['mac'],
        natives: ['mac'],
        emit: () => {},
        web: null,
        sessions: { mac: macSession },
        devtools,
        errorStore,
        restoreNodeEnv: () => {},
        openDevToolsForUser,
      },
      {
        env: {},
        preflight: vi.fn(async () => ({
          report: {
            ok: false,
            diagnostics: ['src/App.tsx:1:1 bad'],
            targets: { mac: { ok: false, ms: 3, diagnostics: ['failed'], errors: [] } },
          },
        })) as any,
        pruneDevBuilds: () => {},
      },
    );

    const ok = await runner.runRound({ at: 0, reason: 'save', files: ['src/App.tsx'], structural: false });
    assert.equal(ok, false);
    assert.equal(errorStore.recorded.length, 1);
    assert.equal(emitException.mock.calls.length, 1);
    assert.equal(showBuildError.mock.calls.length, 1);
    assert.equal(openDevToolsForUser.mock.calls.length, 0);
  });

  test('gives the web target the files of a round that the preflight refuses', async () => {
    const web = { hold: vi.fn(), build: vi.fn() } as unknown as WebRunner;
    const runner = createDevRoundRunner(
      {
        opts: makeBaseOpts({ targets: ['web'] }),
        targets: ['web'],
        natives: [],
        emit: () => {},
        web,
        sessions: {},
        devtools: null,
        errorStore: makeFakeErrorStore(),
        restoreNodeEnv: () => {},
        openDevToolsForUser: async () => {},
      },
      {
        env: {},
        preflight: vi.fn(async () => ({ report: { ok: false, diagnostics: ['bad'], targets: {} } })) as any,
        pruneDevBuilds: () => {},
      },
    );
    const change = { at: 0, reason: 'save', files: ['src/new.ts'], structural: true };
    assert.equal(await runner.runRound(change), false);
    assert.deepEqual(vi.mocked(web.hold).mock.calls, [[change]]);
    assert.equal(vi.mocked(web.build).mock.calls.length, 0);
  });

  test('an error of the first screen stands beside the targets only when none of them says it', async () => {
    const error = Object.assign(new Error('no <div>'), { loc: { file: 'src/App.tsrx', line: 1, column: 4 } });
    const line = 'src/App.tsrx:1:5: error: no <div>';
    const other = 'src/B.tsrx:1:5: error: no <p>';
    const cases: [web: string[], natives: { beside: string[]; mac: string[] } | null, expected: string[]][] = [
      [[], null, [line]],
      [[line], null, [line]],
      [[other], null, [line, other]],
      // Another error in the same file, and another one at the same place.
      [['src/App.tsrx:9:1: error: no <p>'], null, [line, 'src/App.tsrx:9:1: error: no <p>']],
      [['src/App.tsrx:1:5: error: no <p>'], null, [line, 'src/App.tsrx:1:5: error: no <p>']],
      [['error: two files have one name'], null, [line, 'error: two files have one name']],
      // With `--once`, the native targets compile the file of the first screen once more.
      [[other], { beside: [], mac: [other, line] }, [other, other, line]],
      [[line], { beside: [line], mac: ['error: no SDK'] }, [line, 'error: no SDK']],
      [[other], { beside: [line], mac: ['error: no SDK'] }, [line, other, 'error: no SDK']],
      [[], { beside: [line, 'a.css: warning: b'], mac: [] }, [line, 'a.css: warning: b']],
    ];
    for (const [own, native, expected] of cases) {
      const emit = vi.fn();
      const web = {
        build: vi.fn(async () => ({ ok: !own.length, ms: 1, diagnostics: own })),
        show: () => ({ shown: Promise.resolve(true), given: Promise.resolve() }),
      } as unknown as WebRunner;
      const runner = createDevRoundRunner(
        {
          opts: makeBaseOpts({ targets: native ? ['web', 'mac'] : ['web'], once: !!native }),
          targets: native ? ['web', 'mac'] : ['web'],
          natives: native ? ['mac'] : [],
          emit,
          web,
          sessions: { mac: { start: async () => true, showBuildError: async () => {}, dir: () => '' } } as any,
          devtools: null,
          errorStore: makeFakeErrorStore(),
          restoreNodeEnv: () => {},
          openDevToolsForUser: async () => {},
        },
        {
          env: { CI: '1' },
          preflight: vi.fn(async () => ({
            report: { ok: true, diagnostics: [], targets: {} },
            firstScreenError: error,
          })) as any,
          buildTargets: vi.fn(async (_: any, __: any, said: Set<string>) => {
            for (const text of native!.mac) said.add(text);
            return {
              diagnostics: native!.beside.filter((text) => !said.has(text)),
              targets: { mac: { ok: !native!.mac.length, ms: 1, diagnostics: native!.mac } },
            };
          }) as any,
          pruneDevBuilds: () => {},
        },
      );
      await runner.runRound({ at: 0, reason: 'start', files: [], structural: false });
      const event = emit.mock.calls.map(([e]) => e).find((e) => e.event === 'build');
      const { web: onWeb, mac } = event.targets;
      assert.deepEqual([...event.diagnostics, ...onWeb.diagnostics, ...(mac?.diagnostics ?? [])], expected);
    }
  });

  test('runs --once native builds with injected env without mutating process.env and records settled promises', async () => {
    const opts = makeBaseOpts({ targets: ['mac'], once: true });
    const fakeEnv: Record<string, string | undefined> = { NODE_ENV: 'development', CI: '1' };
    const envSnapshots: (string | undefined)[] = [];
    const restoreNodeEnv = vi.fn(() => {
      fakeEnv.NODE_ENV = 'production';
    });
    const start = vi.fn(async () => true);
    const macSession = {
      dir: () => '/virtual/app/.bake/dev/1/mac',
      start,
    } as unknown as NativeSession;

    const runner = createDevRoundRunner(
      {
        opts,
        targets: ['mac'],
        natives: ['mac'],
        emit: () => {},
        web: null,
        sessions: { mac: macSession },
        devtools: null,
        errorStore: makeFakeErrorStore(),
        restoreNodeEnv,
        openDevToolsForUser: async () => {},
      },
      {
        env: fakeEnv,
        buildTargets: vi.fn(async () => {
          envSnapshots.push(fakeEnv.NODE_ENV);
          return {
            diagnostics: [],
            targets: { mac: { ok: true, ms: 12, diagnostics: [], warnings: [], errors: [], dir: '/out/1/mac' } },
          };
        }) as any,
        pruneDevBuilds: () => {},
      },
    );

    const ok = await runner.runRound({ at: 0, reason: 'start', files: [], structural: false });
    assert.equal(ok, true);
    assert.equal(restoreNodeEnv.mock.calls.length, 1);
    assert.deepEqual(envSnapshots, ['production']);
    assert.equal(fakeEnv.NODE_ENV, 'development');
    assert.equal(start.mock.calls.length, 1);
    assert.deepEqual(await Promise.all(runner.settledOnce()), [true]);
  });
});
