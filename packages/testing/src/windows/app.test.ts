// pnpm exec vitest run packages/testing/src/windows/app.test.ts
import { EventEmitter } from 'node:events';
import { describe, expect, test } from 'vitest';
import { createApp, hasContent, type LaunchPlan } from './app.ts';
import { fail } from './errors.ts';

const plan = (over: Partial<LaunchPlan> = {}): LaunchPlan => ({
  exe: 'C:/out/app.exe',
  args: ['--font', 'inter.ttf'],
  env: { A: '1' },
  ready: 'content',
  launchTimeoutMs: 1000,
  ...over,
});

/** A child process as the app module uses one. */
function child(pid: number) {
  const process: any = new EventEmitter();
  process.pid = pid;
  process.stderr = new EventEmitter();
  process.exitCode = null;
  process.signalCode = null;
  process.killed = 0;
  process.kill = () => {
    process.killed += 1;
    process.exit(null, 'SIGTERM');
  };
  process.exit = (code: number | null, signal: string | null = null) => {
    if (process.exitCode !== null || process.signalCode !== null) return;
    process.exitCode = code;
    process.signalCode = signal;
    process.emit('exit', code, signal);
  };
  return process;
}

const notYet = (code: string) => Object.assign(fail('INVALID_STATE', code), { probeCode: code });
const titleBarOnly = { root: { type: 'Document', children: [{ type: 'TitleBar' }] } };
const content = {
  root: { type: 'Document', children: [{ type: 'TitleBar' }, { type: 'Group', aria: 'main' }] },
  client: { width: 402, height: 908 },
};
const windowReply = { hwnd: 77, title: 'BakeNative Desktop', client: { width: 402, height: 908 } };

/** An app over a scripted probe: each command answers with the next of its replies, the last one for good. */
function harness(script: Record<string, any[]>, over: Partial<LaunchPlan> = {}) {
  const started: any[] = [];
  const asked: any[] = [];
  const exits: (() => void)[] = [];
  let clock = 0;
  let current = plan(over);
  const app = createApp({
    plan: () => current,
    probe: async (cmd, args) => {
      asked.push({ cmd, ...args });
      const replies = script[cmd] ?? [];
      const reply = replies.length > 1 ? replies.shift() : replies[0];
      if (reply instanceof Error) throw reply;
      if (typeof reply === 'function') return reply();
      return reply;
    },
    start: (exe, args, options) => {
      const process = child(1000 + started.length);
      started.push({ exe, args, options, process });
      return process;
    },
    exists: (path) => !path.includes('missing'),
    pause: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    atExit: (end) => exits.push(end),
  });
  return {
    app,
    started,
    asked,
    exits,
    replan(next: Partial<LaunchPlan>) {
      current = plan(next);
    },
  };
}

describe('whether a tree has content', () => {
  test("the window's own title bar is not content", () => {
    expect(hasContent(titleBarOnly.root)).toBe(false);
    expect(hasContent(content.root)).toBe(true);
    expect(hasContent({ type: 'Document' })).toBe(false);
    expect(hasContent(undefined)).toBe(false);
  });
});

describe('a launch', () => {
  test('starts the exe with the plan, and is done when the window lists content', async () => {
    const { app, started, asked } = harness({
      window: [notYet('no-window'), notYet('no-window'), windowReply],
      'uia-tree': [titleBarOnly, content],
    });
    const launched = await app.launch();
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      exe: 'C:/out/app.exe',
      args: ['--font', 'inter.ttf'],
      options: { env: { A: '1' }, stdio: ['ignore', 'ignore', 'pipe'] },
    });
    expect(launched).toEqual({ window: windowReply, tree: content });
    expect(app.running()).toEqual(windowReply);
    expect(app.pid).toBe(1000);
    // The window is asked for by the process the launch started, the tree by that window.
    expect(asked.filter((call) => call.cmd === 'window').every((call) => call.pid === 1000)).toBe(true);
    expect(asked.filter((call) => call.cmd === 'uia-tree')).toEqual([
      { cmd: 'uia-tree', hwnd: 77 },
      { cmd: 'uia-tree', hwnd: 77 },
    ]);
  });

  test("a link's query follows the plan's arguments", async () => {
    const { app, started } = harness({ window: [windowReply], 'uia-tree': [content] });
    await app.launch(undefined, 'bake-parity5://cell?bundle=dist&size=390x844&external-capture=');
    expect(started[0].args).toEqual([
      '--font',
      'inter.ttf',
      '--bundle',
      'dist',
      '--size',
      '390x844',
      '--external-capture',
    ]);
  });

  test('puts the window beside the pointer before the app counts as ready', async () => {
    const { app, asked } = harness({ window: [windowReply], 'uia-tree': [content] });
    await app.launch();
    expect(asked.map((call) => call.cmd)).toEqual(['window', 'clear-pointer', 'uia-tree']);
    expect(asked[1]).toEqual({ cmd: 'clear-pointer', hwnd: 77 });
  });

  test('fails at once and ends the app when the pointer stays over the window', async () => {
    const { app, asked, started } = harness({ window: [windowReply], 'clear-pointer': [notYet('pointer-over')] });
    await expect(app.launch()).rejects.toMatchObject({ probeCode: 'pointer-over' });
    expect(asked.map((call) => call.cmd)).toEqual(['window', 'clear-pointer']);
    expect(started[0].process.killed).toBe(1);
    expect(() => app.running()).toThrow();
  });

  test('ready: window is done when the window is up, and reads no tree', async () => {
    const { app, asked } = harness({ window: [notYet('no-window'), windowReply] }, { ready: 'window' });
    const launched = await app.launch();
    expect(launched).toEqual({ window: windowReply });
    expect(asked.some((call) => call.cmd === 'uia-tree')).toBe(false);
    expect(app.running().hwnd).toBe(77);
  });

  test('a window with no title has an empty one', async () => {
    const { app } = harness({ window: [{ hwnd: 5, client: { width: 1, height: 1 } }] }, { ready: 'window' });
    expect((await app.launch()).window).toEqual({ hwnd: 5, title: '', client: { width: 1, height: 1 } });
  });

  test('the plan is read at every launch', async () => {
    const { app, started, replan } = harness({ window: [windowReply] }, { ready: 'window' });
    await app.launch();
    replan({ exe: 'C:/elsewhere/app.exe', ready: 'window' });
    await app.launch();
    expect(started.map((start) => start.exe)).toEqual(['C:/out/app.exe', 'C:/elsewhere/app.exe']);
  });

  test('an exe that is not built is named with how to build it, and nothing starts', async () => {
    const { app, started } = harness({}, { exe: 'C:/missing/app.exe' });
    await expect(app.launch()).rejects.toMatchObject({
      code: 'INVALID_STATE',
      message: expect.stringContaining(
        'C:/missing/app.exe is missing: build it with node tests/e2e/prepare.ts windows (the desktop host) or ' +
          'node tests/e2e/parity5/build.ts --targets web,windows (the parity5 host)',
      ),
    });
    expect(started).toHaveLength(0);
  });

  test('an app that exits before its window says so, with what it wrote', async () => {
    const { app, started } = harness({
      window: [
        () => {
          started[0].process.stderr.emit('data', 'no bundle at dist\n');
          started[0].process.exit(3);
          throw notYet('no-window');
        },
      ],
    });
    await expect(app.launch()).rejects.toMatchObject({
      code: 'ENGINE_FAILURE',
      message:
        'bake-windows-engine: C:/out/app.exe exited with code 3 before it showed its window; it wrote: no bundle at dist',
    });
    expect(() => app.running()).toThrow(/the app is not running/);
  });

  test('an app that never lists content fails in time, names what it waited for, and is ended', async () => {
    const { app, started } = harness({ window: [windowReply], 'uia-tree': [titleBarOnly] });
    await expect(app.launch()).rejects.toMatchObject({
      code: 'ENGINE_FAILURE',
      message: 'bake-windows-engine: C:/out/app.exe did not show content in time',
    });
    expect(started[0].process.killed).toBe(1);
    expect(() => app.running()).toThrow(expect.objectContaining({ code: 'INVALID_STATE' }));
  });

  test("the operation's budget ends a launch before the option's does", async () => {
    const { app, asked } = harness({ window: [notYet('no-window')] }, { launchTimeoutMs: 60000 });
    await expect(app.launch({ timeoutMs: 300 })).rejects.toThrow(/did not show its window in time/);
    expect(asked.length).toBeLessThan(10);
  });

  test('a cancelled launch ends the app', async () => {
    const { app, started } = harness({ window: [notYet('no-window')] });
    const abort = new AbortController();
    abort.abort();
    await expect(app.launch({ signal: abort.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(started[0].process.killed).toBe(1);
  });

  test('a probe that died is not waited out', async () => {
    const { app } = harness({ window: [fail('ENGINE_FAILURE', 'bakenative-win-probe.exe exited with 1')] });
    await expect(app.launch()).rejects.toThrow(/bakenative-win-probe\.exe exited with 1/);
  });
});

describe('the running app', () => {
  test('there is none before a launch, after a stop, and once it exits on its own', async () => {
    const { app, started } = harness({ window: [windowReply] }, { ready: 'window' });
    expect(() => app.running()).toThrow(
      expect.objectContaining({ code: 'INVALID_STATE', message: expect.stringContaining('call app.open() first') }),
    );
    expect(app.pid).toBeUndefined();
    await app.launch();
    await app.stop();
    expect(started[0].process.killed).toBe(1);
    expect(() => app.running()).toThrow(/not running/);
    await app.launch();
    started[1].process.exit(0);
    expect(() => app.running()).toThrow(/not running/);
    expect(app.pid).toBeUndefined();
    // Nothing is left to end.
    await app.stop();
    expect(started[1].process.killed).toBe(0);
  });

  test('a launch ends the app that runs: one app at a time', async () => {
    const { app, started } = harness({ window: [windowReply] }, { ready: 'window' });
    await app.launch();
    await app.launch();
    expect(started).toHaveLength(2);
    expect(started[0].process.killed).toBe(1);
    expect(started[1].process.killed).toBe(0);
    expect(app.pid).toBe(1001);
  });

  test("the app does not outlive the engine's process", async () => {
    const { app, started, exits } = harness({ window: [windowReply] }, { ready: 'window' });
    await app.launch();
    await app.launch();
    expect(exits).toHaveLength(1);
    exits[0]();
    expect(started[1].process.killed).toBe(1);
  });

  test('what the app wrote is kept for an error message, from the last launch only', async () => {
    const { app, started } = harness({ window: [windowReply] }, { ready: 'window' });
    await app.launch();
    expect(app.said()).toBe('');
    started[0].process.stderr.emit('data', 'warning: slow frame\n');
    expect(app.said()).toBe('; it wrote: warning: slow frame');
    await app.launch();
    expect(app.said()).toBe('');
  });
});
