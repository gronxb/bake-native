// The engine the server serves: the GPUI desktop host (bakenative-app.exe) as one worker's app.
//
// - A launch starts the exe fresh; `app.open(path)` on a target with `app.linkBase` starts it
//   with the link's query as arguments. Nothing the app keeps outlives an attempt.
// - The tree is the window's UI Automation control view, read fresh for every observation,
//   locate and action. The viewport is the box of the window's element inside the client area.
// - Input is window messages the native probe posts: the app need not have focus, and other
//   windows are not disturbed.
import { defineEngine, resolveExpression } from '@e2e-dev/core/engine';
import { createActions, ACTIONS, POINTER_ACTIONS } from './actions.ts';
import { type AppDependencies, createApp } from './app.ts';
import { createCapture } from './capture.ts';
import { doctor } from './doctor.ts';
import { fail, NAME } from './errors.ts';
import type { Rect, Size } from './geometry.ts';
import { createKeyboard } from './keyboard.ts';
import { checkOptions, launchPlan } from './options.ts';
import { createPointer } from './pointer.ts';
import { type Probe, startProbe } from './probe.ts';
import type { Seen, Surface } from './surface.ts';
import { uiaToSemantic } from './tree.ts';

export const VERSION = '0.3.0';

/** What the engine reaches the machine through; a test passes its own. */
export interface EngineDependencies {
  /** Starts the native probe at a path. */
  startProbe?: (path: string) => Probe;
  /** How the app's process is started and waited for. */
  app?: Omit<AppDependencies, 'plan' | 'probe'>;
}

/** The engine the server serves. `options` are JSON: they cross the protocol's `initialize`. */
export function bakeWindowsHost(options: any, dependencies: EngineDependencies = {}) {
  const openProbe = dependencies.startProbe ?? startProbe;
  const o = checkOptions(options);
  let plan = launchPlan(o, process.cwd(), process.env);
  let probe: Probe | null = null;
  let wheel = { lines: 3, chars: 3 };
  let revision = 0;
  /** The client area and the viewport in it, as the last read found them. */
  let client: Size | null = null;
  let frame: Rect | null = null;

  const probeCall = (cmd: string, args?: Record<string, unknown>) => (probe ??= openProbe(plan.probe)).call(cmd, args);
  const app = createApp({ ...dependencies.app, plan: () => plan, probe: probeCall });

  const clientArea = (): Size => client ?? app.running().client;

  /** One `uia-tree` reply as what the engine sees: every read is a new revision. */
  const see = (reply: any, whole: boolean): Seen => {
    revision += 1;
    // A probe that does not say the client area leaves the one the launch found.
    client = reply.client ?? app.running().client;
    const seen = uiaToSemantic(reply.root, { revision: String(revision), whole, client: client! });
    frame = seen.frame!;
    return { root: seen.root, bindings: seen.bindings, viewport: seen.viewport! };
  };

  const surface: Surface = {
    probe: probeCall,
    hwnd: () => app.running().hwnd,
    frame: () => frame ?? { x: 0, y: 0, ...clientArea() },
    wheel: () => wheel,
    async read(whole = false) {
      const { hwnd } = app.running();
      let reply: any;
      try {
        reply = await probeCall('uia-tree', { hwnd });
      } catch (error: any) {
        if (error?.probeCode === 'no-window')
          throw fail('INVALID_STATE', `the app's window is gone${app.said()}`, error);
        throw error;
      }
      return see(reply, whole);
    },
  };

  const pointer = createPointer(surface);
  const keyboard = createKeyboard(surface);
  const { perform, performAt } = createActions(surface, pointer, keyboard);
  const capture = createCapture(surface, clientArea);
  const screenshots = capture.artifacts();

  /** Starts the app fresh, with the arguments of `link` when it opens one. */
  const launch = async (context?: any, link?: string) => {
    client = null;
    frame = null;
    const { tree } = await app.launch(context, link);
    // The viewport is known from the tree the launch waited for; a launch that waits for the
    // window only reads no tree, and its viewport is the client area until something does.
    if (tree) see(tree, false);
  };

  const observe = async (_context?: any, observeOptions: any = {}) => {
    const { root, viewport } = await surface.read();
    const { title } = app.running();
    return {
      root,
      viewport,
      ...(title ? { location: title } : {}),
      ...(observeOptions.pixels ? { pixels: await capture.pixels(revision) } : {}),
    };
  };

  // The native probe serializes commands on a single COM client. Retire it with
  // the window so an outstanding UIA call cannot block the next attempt's launch.
  const endAttempt = async () => {
    probe?.close();
    probe = null;
    await app.stop();
  };

  return defineEngine({
    name: NAME,
    version: VERSION,
    spiVersion: 1,
    platform: o.platform,
    workers: 1,
    isolation: 'attempt',
    init: async (info: any) => {
      plan = launchPlan(o, info.projectRoot, info.env);
      const session = await probeCall('session');
      wheel = { lines: session.wheelLines ?? 3, chars: session.wheelChars ?? 3 };
    },
    startAttempt: async (context: any) => screenshots.start(context.artifactsDir),
    endAttempt,
    dispose: endAttempt,
    observe,
    locate: async (expression: any) =>
      resolveExpression(expression, [(await surface.read(true)).root], { textQuery: 'text' }),
    actions: [...ACTIONS],
    perform,
    pointerActions: [...POINTER_ACTIONS],
    performAt,
    keyboard: { type: keyboard.type, press: (key: string) => keyboard.press(key) },
    session: {
      restart: (context: any) => launch(context),
      openLink: (url: string, context: any) => launch(context, url),
    },
    artifacts: { screenshot: (label: string | undefined) => screenshots.screenshot(label) },
    doctor: (info?: any) => doctor(info ? launchPlan(o, info.projectRoot, info.env) : plan),
  } as any);
}
