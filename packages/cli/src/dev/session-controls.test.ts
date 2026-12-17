import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test, vi } from 'vitest';
import type { DevRunner, NativeSession } from '../dev-native-session.ts';
import type { DevErrorPayload } from '../dev-symbolicate.ts';
import type { DevToolsServer } from '../devtools/cdp-server.ts';
import {
  createErrorStore,
  dispatchControlFrame,
  formatDevToolsLaunchNotice,
  openDevToolsForSession,
  planDevToolsLaunch,
  shouldAutoOpenDevTools,
  shouldClearLastErrorAfterRound,
} from './session-controls.ts';

function makeErrorPayload(overrides: Partial<DevErrorPayload> = {}): DevErrorPayload {
  return {
    kind: 'build',
    title: 'Build failed',
    message: 'SyntaxError',
    target: 'web',
    frames: [],
    codeFrame: null,
    timestamp: 123456,
    agentPrompt: 'Fix syntax error in src/App.tsx',
    ...overrides,
  };
}

describe('session-controls pure decisions', () => {
  test('shouldClearLastErrorAfterRound clears build and web errors on ok, keeps native runtime errors', () => {
    assert.equal(shouldClearLastErrorAfterRound(false, makeErrorPayload({ kind: 'build' })), false);
    assert.equal(shouldClearLastErrorAfterRound(true, null), false);
    assert.equal(shouldClearLastErrorAfterRound(true, makeErrorPayload({ kind: 'build', target: 'mac' })), true);
    assert.equal(shouldClearLastErrorAfterRound(true, makeErrorPayload({ kind: 'runtime', target: 'web' })), true);
    assert.equal(shouldClearLastErrorAfterRound(true, makeErrorPayload({ kind: 'runtime', target: 'mac' })), false);
  });

  test('shouldAutoOpenDevTools gates on interactive non-CI non-once non-json sessions', () => {
    assert.equal(
      shouldAutoOpenDevTools({ openDevtools: true, hasDevtools: true, once: false, json: false, ci: undefined }),
      true,
    );
    assert.equal(shouldAutoOpenDevTools({ openDevtools: false, hasDevtools: true, once: false, json: false }), false);
    assert.equal(shouldAutoOpenDevTools({ openDevtools: true, hasDevtools: false, once: false, json: false }), false);
    assert.equal(shouldAutoOpenDevTools({ openDevtools: true, hasDevtools: true, once: true, json: false }), false);
    assert.equal(shouldAutoOpenDevTools({ openDevtools: true, hasDevtools: true, once: false, json: true }), false);
    assert.equal(
      shouldAutoOpenDevTools({ openDevtools: true, hasDevtools: true, once: false, json: false, ci: '1' }),
      false,
    );
  });

  test('planDevToolsLaunch and formatDevToolsLaunchNotice cover web-only, http frontend, and devtools-protocol fallback', () => {
    const webPlan = planDevToolsLaunch({
      webUrl: 'http://localhost:5180/',
      hasNatives: false,
      frontendUrl: 'http://127.0.0.1:8097/devtools/inspector.html',
    });
    assert.deepEqual(webPlan, { url: 'http://localhost:5180/', mode: 'web-with-devtools', webOnly: true });
    assert.equal(
      formatDevToolsLaunchNotice(webPlan, { launched: true }, 'http://127.0.0.1:8097/devtools/inspector.html'),
      'devtools opening Chrome DevTools for http://localhost:5180/',
    );
    assert.equal(
      formatDevToolsLaunchNotice(
        webPlan,
        { launched: false, reason: 'Chrome not found' },
        'http://127.0.0.1:8097/devtools/inspector.html',
      ),
      'devtools http://127.0.0.1:8097/devtools/inspector.html (Chrome not found)',
    );

    const nativeHttpPlan = planDevToolsLaunch({
      webUrl: 'http://localhost:5180/',
      hasNatives: true,
      frontendUrl: 'http://127.0.0.1:8097/devtools/inspector.html',
    });
    assert.deepEqual(nativeHttpPlan, {
      url: 'http://127.0.0.1:8097/devtools/inspector.html',
      mode: 'browser-tab',
      webOnly: false,
    });
    assert.equal(
      formatDevToolsLaunchNotice(nativeHttpPlan, { launched: true }, nativeHttpPlan.url),
      'devtools opening Chrome DevTools (http://127.0.0.1:8097/devtools/inspector.html)',
    );

    const fallbackPlan = planDevToolsLaunch({
      hasNatives: true,
      frontendUrl: 'devtools://devtools/bundled/inspector.html?ws=127.0.0.1:8097/inspector/debug/mac',
    });
    assert.equal(fallbackPlan.mode, 'devtools-protocol');
    assert.equal(
      formatDevToolsLaunchNotice(fallbackPlan, { launched: false }, fallbackPlan.url),
      `devtools ${fallbackPlan.url}`,
    );
  });
});

describe('createErrorStore (in-memory fs)', () => {
  test('persists .bake/last-error.md, copies prompt to clipboard, and clears cleanly without touching disk', () => {
    const root = '/virtual/app';
    const files = new Map<string, string>();
    const dirs: string[] = [];
    const events: Record<string, any>[] = [];
    const clearLastError = vi.fn();
    let copyResult: { ok: boolean; reason?: string } = { ok: true };
    const copied: string[] = [];

    const store = createErrorStore({
      root,
      getDevtools: () => ({ clearLastError }) as unknown as DevToolsServer,
      emit: (e) => events.push(e),
      copyToClipboard: (text) => {
        copied.push(text);
        return copyResult;
      },
      fs: {
        mkdirSync: (p) => {
          dirs.push(p);
        },
        writeFileSync: (p, data) => {
          files.set(p, data);
        },
        rmSync: (p) => {
          files.delete(p);
        },
      },
    });

    store.copyErrorPromptForAgent();
    assert.equal(events.at(-1)?.message, 'ai       no active error to copy');

    const payload = makeErrorPayload({ agentPrompt: 'PROMPT_BODY' });
    store.recordLastError(payload);
    assert.equal(store.getLastError(), payload);
    assert.deepEqual(dirs, [join(root, '.bake')]);
    assert.equal(files.get(join(root, '.bake', 'last-error.md')), 'PROMPT_BODY\n');

    store.copyErrorPromptForAgent();
    assert.deepEqual(copied, ['PROMPT_BODY']);
    assert.match(events.at(-1)?.message, /copied error prompt to clipboard/);

    copyResult = { ok: false, reason: 'pbcopy missing' };
    store.copyErrorPromptForAgent('EXPLICIT');
    assert.deepEqual(copied, ['PROMPT_BODY', 'EXPLICIT']);
    assert.match(events.at(-1)?.message, /clipboard unavailable \(pbcopy missing\)/);

    store.clearLastError();
    assert.equal(store.getLastError(), null);
    assert.equal(clearLastError.mock.calls.length, 1);
    assert.equal(files.has(join(root, '.bake', 'last-error.md')), false);
  });

  test('ignores filesystem errors gracefully when recording or clearing last error', () => {
    const store = createErrorStore({
      root: '/readonly/app',
      getDevtools: () => null,
      emit: () => {},
      fs: {
        mkdirSync: () => {
          throw new Error('EROFS');
        },
        writeFileSync: () => {
          throw new Error('EROFS');
        },
        rmSync: () => {
          throw new Error('EROFS');
        },
      },
    });
    const payload = makeErrorPayload();
    assert.doesNotThrow(() => store.recordLastError(payload));
    assert.equal(store.getLastError(), payload);
    assert.doesNotThrow(() => store.clearLastError());
    assert.equal(store.getLastError(), null);
  });
});

describe('openDevToolsForSession and dispatchControlFrame', () => {
  test('openDevToolsForSession ensures frontend only for native sessions and reports disabled state', async () => {
    const events: Record<string, any>[] = [];
    await openDevToolsForSession({ devtools: null, hasNatives: false, emit: (e) => events.push(e) });
    assert.equal(events.at(-1)?.message, 'devtools is disabled (--no-devtools)');

    const ensureFrontend = vi.fn(async () => true);
    const devtools = {
      hasFrontend: () => false,
      ensureFrontend,
      devtoolsFrontendUrl: () => 'http://127.0.0.1:8097/devtools/inspector.html',
    } as unknown as DevToolsServer;

    await openDevToolsForSession({
      devtools,
      webUrl: 'http://localhost:5180/',
      hasNatives: false,
      emit: (e) => events.push(e),
      launch: () => ({ launched: true }),
    });
    assert.equal(ensureFrontend.mock.calls.length, 0);

    await openDevToolsForSession({
      devtools,
      hasNatives: true,
      emit: (e) => events.push(e),
      launch: () => ({ launched: true }),
    });
    assert.equal(ensureFrontend.mock.calls.length, 1);
  });

  test('dispatchControlFrame routes console, bridge, uncaught error, and shown frames', () => {
    const handleBridgeLine = vi.fn((text: string) => text.startsWith('BRIDGE'));
    const handleUncaughtConsoleError = vi.fn();
    const log = vi.fn();
    const shown = vi.fn();
    const sessions = {
      mac: { handleBridgeLine, handleUncaughtConsoleError, log } as unknown as NativeSession,
    };
    const runners = {
      mac: { shown } as unknown as DevRunner,
    };

    dispatchControlFrame(
      { platform: 'mac' },
      { type: 'console', text: 'BRIDGE payload', level: 'log' },
      { sessions, runners },
    );
    assert.equal(log.mock.calls.length, 0);

    dispatchControlFrame(
      { platform: 'mac' },
      { type: 'console', text: 'Uncaught ReferenceError: x', level: 'error' },
      { sessions, runners },
    );
    assert.deepEqual(handleUncaughtConsoleError.mock.calls, [['Uncaught ReferenceError: x']]);
    assert.deepEqual(log.mock.calls, [['error: Uncaught ReferenceError: x', 'host']]);

    dispatchControlFrame(
      { platform: 'mac' },
      { type: 'console', text: 'careful', level: 'warn' },
      { sessions, runners },
    );
    assert.deepEqual(log.mock.calls[1], ['warn: careful', 'host']);

    dispatchControlFrame(
      { platform: 'mac' },
      { type: 'shown', build: '4', phase: 'hydrated', ms: '19' },
      { sessions, runners },
    );
    assert.deepEqual(shown.mock.calls, [[4, 'hydrated', 19]]);
  });
});
