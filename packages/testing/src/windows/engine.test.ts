// pnpm exec vitest run packages/testing/src/windows/engine.test.ts
// The engine put together, over a scripted probe and a process that is not started: what a test
// sees of a window whose accessibility root is the whole client area, and of one whose root is
// the content area under a title bar.
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { bakeWindowsHost } from './engine.ts';
import { fail } from './errors.ts';

const CLIENT = { width: 402, height: 908 };
const WHOLE = { x: 0, y: 0, ...CLIENT };
const CONTENT = { x: 0, y: 34, width: 402, height: 874 };
const context = { timeoutMs: 5000, signal: new AbortController().signal };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A window whose root reports \`root\`, with one button 100 DIPs below the top of the page. */
const tree = (root: typeof WHOLE) => ({
  type: 'Document',
  rid: [42, 9001],
  rect: root,
  children: [
    { type: 'TitleBar', name: '' },
    {
      type: 'Button',
      aria: 'button',
      name: 'Save',
      rid: [42, 9001, 4, 1],
      rect: { x: 16, y: 134, width: 64, height: 36 },
    },
  ],
});

function harness(
  options: object,
  { root = WHOLE, sayClient = true }: { root?: typeof WHOLE; sayClient?: boolean } = {},
) {
  const sent: any[] = [];
  const started: any[] = [];
  let closed = 0;
  const engine: any = bakeWindowsHost(
    { exe: 'host/app.exe', ...options },
    {
      startProbe: (path) => ({
        async call(cmd, args = {}) {
          sent.push({ cmd, ...args });
          switch (cmd) {
            case 'session':
              return { interactive: true, shown: true, wheelLines: 3, wheelChars: 3 };
            case 'window':
              if (!started.length) throw Object.assign(fail('INVALID_STATE', 'no window'), { probeCode: 'no-window' });
              return { hwnd: 77, title: 'BakeNative Desktop', client: CLIENT };
            case 'uia-tree':
              return { root: tree(root), scale: 1, ...(sayClient ? { client: CLIENT } : {}) };
            case 'capture': {
              writeFileSync(args.out as string, Buffer.from([1, 2, 3]));
              const part: any = args.rect ?? WHOLE;
              return { width: part.width, height: part.height, scale: 1, nonBlack: 1, method: 'window' };
            }
            default:
              return { probe: path };
          }
        },
        close() {
          closed += 1;
        },
      }),
      app: {
        start: (exe, args, launch) => {
          const process: any = new EventEmitter();
          Object.assign(process, {
            pid: 4000 + started.length,
            stderr: new EventEmitter(),
            exitCode: null,
            signalCode: null,
          });
          process.kill = () => {
            process.signalCode = 'SIGTERM';
            process.emit('exit', null, 'SIGTERM');
          };
          started.push({ exe, args, launch, process });
          return process;
        },
        exists: () => true,
        pause: async () => {},
        atExit: () => {},
      },
    },
  );
  const artifactsDir = mkdtempSync(join(tmpdir(), 'bake-windows-engine-'));
  dirs.push(artifactsDir);
  const open = async () => {
    await engine.init({ projectRoot: resolve('/project'), env: {} });
    await engine.startAttempt({ artifactsDir });
    await engine.session.restart(context);
  };
  const last = (cmd: string) => sent.filter((call) => call.cmd === cmd).at(-1);
  return { engine, sent, started, artifactsDir, open, last, closed: () => closed };
}

describe('a window whose accessibility root is its whole client area', () => {
  test('the viewport is the client area, and boxes, points and captures are measured in it', async () => {
    const { engine, open, last, artifactsDir } = harness({});
    await open();
    const seen = await engine.observe(context, { pixels: true });
    expect(seen.viewport).toEqual(CLIENT);
    expect(seen.location).toBe('BakeNative Desktop');
    expect(seen.root.rect).toEqual(WHOLE);
    expect(seen.root.children[0]).toMatchObject({ role: 'button', rect: { x: 16, y: 134, width: 64, height: 36 } });
    expect(seen.pixels).toMatchObject({ mediaType: 'image/png', width: 402, height: 908, scale: 1 });
    expect(last('capture').rect).toBeUndefined();

    await engine.performAt({ x: 10, y: 10 }, { kind: 'tap' }, context);
    expect(last('click')).toEqual({ cmd: 'click', hwnd: 77, x: 10, y: 10 });

    const shot = await engine.artifacts.screenshot('home');
    expect(shot).toBe('screenshots/001-home.png');
    expect(last('capture')).toEqual({ cmd: 'capture', hwnd: 77, out: join(artifactsDir, shot) });
    expect([...readFileSync(join(artifactsDir, shot))]).toEqual([1, 2, 3]);
  });
});

describe('a window whose accessibility root is the content area under a title bar', () => {
  test('the viewport is the content area: the page starts at its top, and a node is where the page puts it', async () => {
    const { engine, open } = harness({}, { root: CONTENT });
    await open();
    const seen = await engine.observe(context, {});
    expect(seen.viewport).toEqual({ width: 402, height: 874 });
    expect(seen.root.rect).toEqual({ x: 0, y: 0, width: 402, height: 874 });
    expect(seen.root.children[0].rect).toEqual({ x: 16, y: 100, width: 64, height: 36 });
    const [found] = await engine.locate(
      { kind: 'query', query: { kind: 'role', value: { kind: 'string', value: 'button', exact: true } } },
      context,
    );
    expect(found.rect).toEqual({ x: 16, y: 100, width: 64, height: 36 });
  });

  test('a point of the viewport reaches the window below the bar, so no tap lands on the bar', async () => {
    const { engine, open, last } = harness({}, { root: CONTENT });
    await open();
    await engine.performAt({ x: 10, y: 0 }, { kind: 'tap' }, context);
    expect(last('click')).toEqual({ cmd: 'click', hwnd: 77, x: 10, y: 34 });
    const [save] = (await engine.observe(context, {})).root.children;
    await engine.perform(save.ref, { kind: 'secondaryTap' }, context);
    // The centre of the button: (48, 118) in the viewport, (48, 152) in the client area.
    expect(last('click')).toEqual({ cmd: 'click', hwnd: 77, x: 48, y: 152, button: 'right' });
  });

  test('a screenshot and an observation show the viewport only: the size the runner crops a node from', async () => {
    const { engine, open, last } = harness({}, { root: CONTENT });
    await open();
    await engine.artifacts.screenshot('home');
    expect(last('capture').rect).toEqual(CONTENT);
    const { pixels, viewport } = await engine.observe(context, { pixels: true });
    expect(last('capture').rect).toEqual(CONTENT);
    expect([pixels.width, pixels.height]).toEqual([viewport.width * pixels.scale, viewport.height * pixels.scale]);
  });

  test('a probe that does not say the client area leaves the one the window had at launch', async () => {
    const { engine, open, last } = harness({}, { root: CONTENT, sayClient: false });
    await open();
    expect((await engine.observe(context, {})).viewport).toEqual({ width: 402, height: 874 });
    await engine.artifacts.screenshot('home');
    expect(last('capture').rect).toEqual(CONTENT);
  });
});

describe('a host that is only captured', () => {
  test('a link starts it with the query as arguments; ready: window reads no tree, and a capture is the client area', async () => {
    const { engine, sent, started, last } = harness({ ready: 'window', args: ['--font', 'Inter'] });
    await engine.init({ projectRoot: resolve('/project'), env: { A: '1' } });
    await engine.startAttempt({ artifactsDir: mkdtempSync(join(tmpdir(), 'bake-windows-engine-')) });
    await engine.session.openLink('bake-parity5://cell?bundle=dist&size=390x844&external-capture=', context);
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      exe: resolve('/project', 'host/app.exe'),
      args: ['--font', 'Inter', '--bundle', 'dist', '--size', '390x844', '--external-capture'],
      launch: { env: { A: '1' } },
    });
    await engine.artifacts.screenshot('snapshot');
    // The host holds its frame while it waits for the capture: nothing asks it for a tree.
    expect(sent.some((call) => call.cmd === 'uia-tree')).toBe(false);
    expect(last('capture').rect).toBeUndefined();
    dirs.push(join(last('capture').out, '../..'));
  });

  test('each link is a fresh launch: the app that ran is ended first', async () => {
    const { engine, started } = harness({ ready: 'window' });
    await engine.init({ projectRoot: resolve('/project'), env: {} });
    await engine.session.openLink('bake-parity5://cell?size=390x844', context);
    await engine.session.openLink('bake-parity5://cell?size=820x1180', context);
    expect(started.map((start) => start.args)).toEqual([
      ['--size', '390x844'],
      ['--size', '820x1180'],
    ]);
    expect(started[0].process.signalCode).toBe('SIGTERM');
    expect(started[1].process.signalCode).toBeNull();
  });
});

describe('the life of a worker', () => {
  test('nothing can be read or done before the app is open, and the error says to open it', async () => {
    const { engine } = harness({});
    await engine.init({ projectRoot: resolve('/project'), env: {} });
    for (const act of [
      () => engine.observe(context, {}),
      () => engine.performAt({ x: 1, y: 1 }, { kind: 'tap' }, context),
      () => engine.keyboard.press('Enter', context),
    ])
      await expect(act()).rejects.toMatchObject({
        code: 'INVALID_STATE',
        message: 'bake-windows-engine: the app is not running: call app.open() first',
      });
  });

  test('the probe is found against the project root, next to the exe', async () => {
    const { engine } = harness({});
    await engine.init({ projectRoot: resolve('/project'), env: {} });
    const checks = await engine.doctor({ projectRoot: resolve('/project'), env: {} });
    expect(checks.map((check: any) => check.message.split(' is missing')[0])).toEqual([
      resolve('/project/host/app.exe'),
      resolve('/project/host/bakenative-win-probe.exe'),
    ]);
  });

  test('each attempt releases its UI Automation client with its app', async () => {
    const { engine, open, started, closed } = harness({});
    await open();
    await engine.endAttempt();
    expect(closed()).toBe(1);
    expect(started[0].process.signalCode).toBe('SIGTERM');
    await expect(engine.observe(context, {})).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await engine.session.restart(context);
    await engine.dispose();
    expect(started[1].process.signalCode).toBe('SIGTERM');
    expect(closed()).toBe(2);
  });
});
