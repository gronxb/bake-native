// The app under test as a process: started fresh by every launch, ended with the attempt.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { BUILD, fail } from './errors.ts';
import type { Size } from './geometry.ts';
import { launchArguments } from './options.ts';

/** What a launch runs (`launchPlan`). */
export interface LaunchPlan {
  exe: string;
  args: string[];
  env: Record<string, string>;
  /** `content`: the window lists something of the app's. `window`: the window is up. */
  ready: 'content' | 'window';
  launchTimeoutMs: number;
}

export interface AppWindow {
  hwnd: number;
  title: string;
  /** The client area in DIPs. */
  client: Size;
}

/** What a launch found: the window, and the tree that showed content when it waited for content. */
export interface Launched {
  window: AppWindow;
  tree?: any;
}

/** Whether the probe's `uia-tree` root lists anything besides the window's own title bar. */
export function hasContent(root: any): boolean {
  return (root?.children ?? []).some((node: any) => node.type !== 'TitleBar');
}

export interface AppDependencies {
  /** What the next launch runs: the plan changes when the worker's `init` names the project root. */
  plan(): LaunchPlan;
  probe(cmd: string, args?: Record<string, unknown>): Promise<any>;
  start?: (exe: string, args: string[], options: object) => ChildProcess;
  exists?: (path: string) => boolean;
  pause?: (ms: number) => Promise<unknown>;
  now?: () => number;
  /** Runs `end` when this process exits: a server that loses its connection exits without `dispose`. */
  atExit?: (end: () => void) => void;
}

export function createApp({
  plan,
  probe,
  start = (exe, args, options) => spawn(exe, args, options),
  exists = existsSync,
  pause = sleep,
  now = Date.now,
  atExit = (end) => void process.once('exit', end),
}: AppDependencies) {
  let child: ChildProcess | null = null;
  let win: AppWindow | null = null;
  let stderrTail = '';
  let hooked = false;

  /** What the app wrote to stderr, for an error message. */
  const said = () => (stderrTail.trim() ? `; it wrote: ${stderrTail.trim().slice(-1500)}` : '');

  const stop = async () => {
    const ending = child;
    child = null;
    win = null;
    if (!ending || ending.exitCode !== null || ending.signalCode !== null) return;
    const gone = new Promise((done) => ending.once('exit', done));
    ending.kill();
    await Promise.race([gone, pause(3000)]);
  };

  const running = (): AppWindow => {
    if (!win) throw fail('INVALID_STATE', 'the app is not running: call app.open() first');
    return win;
  };

  /**
   * Ends the running app, starts the exe with the plan's arguments and those of `link`, and waits
   * until it is ready.
   */
  const launch = async (context?: any, link?: string): Promise<Launched> => {
    await stop();
    const { exe, args, env, ready, launchTimeoutMs } = plan();
    const argv = launchArguments(args, link);
    if (!exists(exe)) throw fail('INVALID_STATE', `${exe} is missing: ${BUILD}`);
    if (!hooked) {
      hooked = true;
      atExit(() => child?.kill());
    }
    stderrTail = '';
    const started = start(exe, argv, { env, stdio: ['ignore', 'ignore', 'pipe'] });
    child = started;
    let ended: string | null = null;
    started.stderr?.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-4000);
    });
    started.once('error', (error) => {
      ended = `did not start: ${error.message}`;
    });
    started.once('exit', (code, signal) => {
      ended ??= `exited with ${signal ?? `code ${code}`}`;
      if (child === started) {
        child = null;
        win = null;
      }
    });
    const deadline = now() + Math.min(launchTimeoutMs, context?.timeoutMs ?? Infinity);
    let waitingFor = 'its window';
    for (;;) {
      if (ended) throw fail('ENGINE_FAILURE', `${exe} ${ended} before it showed ${waitingFor}${said()}`);
      if (context?.signal?.aborted) {
        await stop();
        throw fail('CANCELLED', 'the launch was cancelled');
      }
      try {
        const found = await probe('window', { pid: started.pid });
        // The host opens its window in the middle of the screen, where the real pointer often rests.
        await probe('clear-pointer', { hwnd: found.hwnd });
        const window = { hwnd: found.hwnd, title: found.title ?? '', client: found.client };
        if (ready === 'window') {
          win = window;
          return { window };
        }
        waitingFor = 'content';
        const tree = await probe('uia-tree', { hwnd: found.hwnd });
        if (hasContent(tree.root)) {
          win = window;
          return { window, tree };
        }
      } catch (error: any) {
        // No window yet, or one that does not answer yet: both pass. A probe that died does not.
        if (error?.probeCode === undefined) throw error;
        if (error.probeCode === 'pointer-over') {
          await stop();
          throw error;
        }
      }
      if (now() > deadline) {
        await stop();
        throw fail('ENGINE_FAILURE', `${exe} did not show ${waitingFor} in time${said()}`);
      }
      await pause(100);
    }
  };

  return {
    launch,
    stop,
    running,
    said,
    /** The running app's process id, or undefined. */
    get pid() {
      return child?.pid;
    },
  };
}

export type App = ReturnType<typeof createApp>;
