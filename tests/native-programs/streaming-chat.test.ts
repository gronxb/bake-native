// examples/streaming-chat on the desktop host. It starts bake_gpui_check, which the CI job
// signal-engine-and-rust builds; without it the test fails.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStreamingChatServer } from '../../examples/streaming-chat/server.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const exampleDir = join(repo, 'examples/streaming-chat');
const hbcPath = join(exampleDir, 'dist/windows/app.hbc');

function findGpuiCheckBinary(): string | null {
  if (process.env.BAKE_GPUI_CHECK && existsSync(process.env.BAKE_GPUI_CHECK)) {
    return process.env.BAKE_GPUI_CHECK;
  }
  const ext = process.platform === 'win32' ? '.exe' : '';
  const targetDir = process.env.CARGO_TARGET_DIR || join(repo, 'native/rust/target');
  const candidates = [
    join(targetDir, 'unit-perf', `bake_gpui_check${ext}`),
    join(targetDir, 'debug', `bake_gpui_check${ext}`),
    join(targetDir, 'release', `bake_gpui_check${ext}`),
    join(repo, '.bake-check/rust-bin', `bake_gpui_check${ext}`),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

describe('streaming-chat on the desktop host', () => {
  let srv: Awaited<ReturnType<typeof startStreamingChatServer>>;

  beforeAll(async () => {
    // Always build: a bundle left from an older core can speak an older host protocol.
    execFileSync(
      process.execPath,
      [join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'windows', '--root', exampleDir],
      { cwd: repo, stdio: 'pipe', timeout: 120000 },
    );
    srv = await startStreamingChatServer(0);
  }, 120000);

  afterAll(async () => {
    if (srv?.server) {
      await new Promise<void>((resolveClose) => srv.server.close(() => resolveClose()));
    }
  });

  it('desktop (bake-host-gpui): IME, cursor/selection, fetch, SSE streaming, async HTTP images, a11y, and CSS transforms', async () => {
    const bin = findGpuiCheckBinary();
    expect(
      bin,
      'bake_gpui_check binary must exist (run cargo build -p bake-host-gpui --bin bake_gpui_check)',
    ).toBeTruthy();

    const script = [
      // 1. Wait for initial GET /api/threads fetch & async PNG avatar decode
      { op: 'waitText', text: 'Release Checklist', timeoutMs: 5000 },
      { op: 'waitImages', timeoutMs: 5000 },
      { op: 'waitText', text: 'Images loaded: 1', timeoutMs: 5000 },

      // 2. Verify accessibility roles, live region, and initial thread state
      { op: 'assertA11y', testId: 'thread-title', role: 'heading', nameContains: 'Desktop & Mobile Parity' },
      { op: 'assertA11y', testId: 'stream-status', live: 'polite', nameContains: 'Synced' },
      { op: 'assertA11y', testId: 'composer', role: 'textbox' },
      { op: 'assertA11y', testId: 'send-btn', role: 'button', nameContains: 'Send' },

      // 3. Switch threads via click and return
      { op: 'click', testId: 'thread-release' },
      { op: 'assertA11y', testId: 'thread-title', nameContains: 'Release Checklist' },
      { op: 'click', testId: 'thread-parity' },
      { op: 'assertA11y', testId: 'thread-title', nameContains: 'Desktop & Mobile Parity' },

      // 4. Expand reasoning accordion -> verify aria-expanded + CSS transform: rotate(90deg)
      { op: 'assertTransform', testId: 'chevron-m1', rotated: false },
      { op: 'click', testId: 'thinking-toggle-m1' },
      { op: 'assertA11y', testId: 'thinking-toggle-m1', expanded: true },
      { op: 'assertTransform', testId: 'chevron-m1', rotated: true },

      // 5. Korean IME preedit + commit, mid-string caret edit, Shift+Enter newline -> send-btn scale(1.06)
      { op: 'focus', testId: 'composer' },
      { op: 'imeMark', text: 'ㅎ' },
      { op: 'imeMark', text: '하' },
      { op: 'imeMark', text: '한' },
      { op: 'imeCommit', text: '한글 ' },
      { op: 'type', text: 'chat' },
      { op: 'key', key: 'ArrowLeft' },
      { op: 'key', key: 'ArrowLeft' },
      { op: 'key', key: 'ArrowLeft' },
      { op: 'key', key: 'ArrowLeft' },
      { op: 'type', text: 'AI ' },
      { op: 'key', key: 'End' },
      { op: 'assertA11y', testId: 'composer', value: '한글 AI chat' },
      { op: 'assertTransform', testId: 'send-btn', scaled: true },

      // 6. Send prompt -> real chunked SSE stream -> async PNG attachment decode -> live-region announcement
      { op: 'click', testId: 'send-btn' },
      { op: 'waitText', text: 'Streaming reply for: 한글 AI chat — verified over chunked SSE.', timeoutMs: 5000 },
      { op: 'waitText', text: 'Response complete', timeoutMs: 5000 },
      { op: 'waitImages', timeoutMs: 5000 },
      { op: 'assertA11y', testId: 'stream-status', live: 'polite', nameContains: 'Response complete' },
      { op: 'assertAnnouncement', contains: 'Response complete' },
      { op: 'waitText', text: 'Images loaded: 2', timeoutMs: 5000 },

      // 7. Toggle dark mode environment cleanly
      { op: 'setEnv', dark: true, dpr: 2.0 },
      { op: 'wait', ms: 30 },
    ];

    const env = { ...process.env };
    if (process.platform === 'win32') {
      const hermesDir = join(repo, 'native/hermes/artifacts/windows/x64');
      env.PATH = `${hermesDir};${env.PATH ?? ''}`;
    }

    const stdout = await new Promise<string>((resolveOut, rejectOut) => {
      const child = spawn(
        bin!,
        [
          '--bundle',
          hbcPath,
          '--width',
          '1024',
          '--height',
          '720',
          '--dpr',
          '2',
          '--prelude',
          `globalThis.__BAKE_CHAT_API = ${JSON.stringify(srv.url)};`,
          '--a11y',
          '--scene',
          '--script',
          '-',
        ],
        { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
      );
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d.toString('utf8')));
      child.stderr.on('data', (d) => (err += d.toString('utf8')));
      const timer = setTimeout(() => {
        child.kill();
        rejectOut(new Error(`bake_gpui_check timed out\nstderr: ${err}`));
      }, 30000);
      child.on('error', (e) => {
        clearTimeout(timer);
        rejectOut(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolveOut(out);
        else rejectOut(new Error(`bake_gpui_check exited ${code}\nstderr: ${err}\nstdout: ${out}`));
      });
      child.stdin.end(JSON.stringify(script));
    });

    const result = JSON.parse(stdout.trim());
    expect(result.ok).toBe(true);
    expect(result.stepsExecuted).toBe(script.length);
    expect(result.sceneRecords).toBeGreaterThan(10);
    expect(Array.isArray(result.announcements)).toBe(true);
    expect(result.announcements.some((a: any) => String(a.text).includes('Response complete'))).toBe(true);
  }, 60000);
});
