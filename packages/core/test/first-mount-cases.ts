import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { TAG_ID } from '../src/signal/style-keys.js';
import { buildFlags } from './build-flags.ts';

// The first mount waits for what was handed over (first-mount.js), on a host that shows a baked first screen. Each
// renderer runs these cases with the same two pages of its own: a box with the text `<name> <who>`, `who` a prop.

interface Renderer {
  mount(App: unknown): void;
}

const turn = () => new Promise((done) => setTimeout(done));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const ready = new Promise<void>((yes, no) => ((resolve = yes), (reject = no)));
  return { ready, resolve, reject };
}

/** The uncaught errors while `run` runs. */
async function uncaught(run: () => Promise<void> | void) {
  const errors: unknown[] = [];
  const listen = (error: unknown) => errors.push(error);
  const others = process.listeners('unhandledRejection');
  others.forEach((other) => process.off('unhandledRejection', other));
  process.on('unhandledRejection', listen);
  try {
    await run();
    await turn();
    await turn();
  } finally {
    process.off('unhandledRejection', listen);
    others.forEach((other) => process.on('unhandledRejection', other));
  }
  return errors;
}

export function firstMountCases(load: () => Promise<Renderer>, First: unknown, Second: unknown) {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    delete (globalThis as any).__bakeRoot;
  });

  /** A host that shows the baked text `First baked`, with one runtime of its own. */
  async function start({ dev = false } = {}) {
    vi.resetModules();
    const bn: any = createMockHost();
    const box = bn.create(TAG_ID.View);
    const text = bn.create(TAG_ID.Text);
    bn.text(text, 'First baked');
    bn.insert(box, text, null);
    bn.insert(bn.root(), box, null);
    const node = (h: any, children: unknown[]) => ({ kind: h.kind, customType: 0, h, text: h.text, children });
    bn.takeHydrationTree = () => ({ children: [node(box, [node(text, [])])] });
    for (const [flag, value] of Object.entries({ ...buildFlags(), __BAKE_DEV__: dev })) vi.stubGlobal(flag, value);
    vi.stubGlobal('__bn', bn);
    vi.stubGlobal('__bakeInitialProps', undefined);
    const { mount } = await load();
    const { beforeFirstMount } = await import('../src/first-mount.js');
    const created = bn._stats.nodesCreated;
    const texts = (at = bn.root()): string[] => [
      ...(at.text ? [String(at.text)] : []),
      ...at.children.flatMap((child: any) => texts(child)),
    ];
    return {
      mount,
      beforeFirstMount,
      texts,
      root: () => (globalThis as any).__bakeRoot,
      created: () => bn._stats.nodesCreated - created,
    };
  }

  test('with nothing handed over, the app is mounted in the same call', async () => {
    const host = await start();
    host.mount(First);
    expect(host.texts()).toEqual(['First app']);
    expect(host.created()).toBe(0);
  });

  test('with all there, the app is mounted in the same call', async () => {
    const host = await start();
    host.beforeFirstMount(() => undefined);
    host.mount(First);
    expect(host.texts()).toEqual(['First app']);
  });

  test('the baked screen stays until the app can be drawn, and the app takes over its views', async () => {
    const host = await start();
    const wait = deferred();
    let ready = false;
    host.beforeFirstMount(() => (ready ? undefined : { what: 'It', ready: wait.ready }));
    host.mount(First);
    await turn();
    expect(host.texts()).toEqual(['First baked']);
    ready = true;
    wait.resolve();
    await turn();
    expect(host.texts()).toEqual(['First app']);
    expect(host.created()).toBe(0);
  });

  test('a promise that is there in microtasks mounts the app before the host goes on', async () => {
    const host = await start();
    let ready = false;
    const load = Promise.resolve().then(() => void (ready = true));
    host.beforeFirstMount(() => (ready ? undefined : { what: 'It', ready: load }));
    host.mount(First);
    // The host empties the microtask queue once before it goes on. `nextTick` comes before it in Node.
    await new Promise((done) => setImmediate(done));
    expect(host.texts()).toEqual(['First app']);
  });

  test('a root that ends while it waits is never mounted and leaves nothing on the screen', async () => {
    const host = await start();
    const wait = deferred();
    host.beforeFirstMount(() => ({ what: 'It', ready: wait.ready }));
    host.mount(First);
    host.root().dispose();
    expect(host.texts()).toEqual([]);
    wait.resolve();
    const errors = await uncaught(turn as () => Promise<void>);
    expect([errors, host.texts()]).toEqual([[], []]);
  });

  test('an update while it waits is what gets mounted', async () => {
    const host = await start();
    const wait = deferred();
    let ready = false;
    host.beforeFirstMount(() => (ready ? undefined : { what: 'It', ready: wait.ready }));
    host.mount(First);
    host.root().rerender(Second);
    await turn();
    expect(host.texts()).toEqual(['First baked']);
    ready = true;
    wait.resolve();
    await turn();
    expect(host.texts()).toEqual(['Second app']);
  });

  test('props of the host come after the mount, also when it waited', async () => {
    const host = await start();
    const wait = deferred();
    let ready = false;
    vi.stubGlobal('__bakeInitialProps', { who: 'host' });
    host.beforeFirstMount(() => (ready ? undefined : { what: 'It', ready: wait.ready }));
    host.mount(First);
    ready = true;
    wait.resolve();
    await turn();
    await turn();
    expect(host.texts()).toEqual(['First host']);
  });

  test('a load that fails is one uncaught error, and nothing is mounted until an update asks again', async () => {
    const host = await start();
    const broken = deferred();
    const offline = new Error('offline');
    let wait: { what: string; ready: Promise<void> } | undefined = { what: 'It', ready: broken.ready };
    host.beforeFirstMount(() => wait);
    host.mount(First);
    const errors = await uncaught(() => broken.reject(offline));
    expect(errors).toEqual([offline]);
    expect(host.texts()).toEqual(['First baked']);
    wait = undefined;
    host.root().rerender(First);
    expect(host.texts()).toEqual(['First app']);
  });

  test('a second root does not wait for what the first one waits for', async () => {
    const host = await start();
    const load = vi.fn(() => ({ what: 'It', ready: deferred().ready }));
    host.beforeFirstMount(load);
    host.mount(First);
    host.mount(Second);
    expect(host.texts()).toEqual(['Second app']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('a root that lost its place to another one is not mounted later, and its end leaves the other one', async () => {
    const host = await start();
    const wait = deferred();
    let ready = false;
    host.beforeFirstMount(() => (ready ? undefined : { what: 'It', ready: wait.ready }));
    host.mount(First);
    const first = host.root();
    host.mount(Second);
    ready = true;
    wait.resolve();
    expect(await uncaught(turn as () => Promise<void>)).toEqual([]);
    expect(host.texts()).toEqual(['Second app']);
    first.dispose();
    expect(host.texts()).toEqual(['Second app']);
  });

  test('an update that waits for the same promise gives one error when it fails', async () => {
    const host = await start();
    const broken = deferred();
    host.beforeFirstMount(() => ({ what: 'It', ready: broken.ready }));
    host.mount(First);
    host.root().rerender(Second);
    const offline = new Error('offline');
    expect(await uncaught(() => broken.reject(offline))).toEqual([offline]);
  });

  test('a load that fails after the root has ended is no error', async () => {
    const host = await start();
    const broken = deferred();
    host.beforeFirstMount(() => ({ what: 'It', ready: broken.ready }));
    host.mount(First);
    host.root().dispose();
    expect(await uncaught(() => broken.reject(new Error('offline')))).toEqual([]);
  });

  test('an update that throws while it asks ends the older wait', async () => {
    const host = await start();
    const wait = deferred();
    let ask: () => unknown = () => ({ what: 'It', ready: wait.ready });
    host.beforeFirstMount((() => ask()) as never);
    host.mount(First);
    ask = () => {
      throw new Error('broken');
    };
    expect(() => host.root().rerender(Second)).toThrow('broken');
    ask = () => undefined;
    wait.resolve();
    await turn();
    expect(host.texts()).toEqual(['First baked']);
  });

  test('a root that is updated while it asks is mounted once, with the update', async () => {
    const host = await start();
    const wait = deferred();
    let ready = false;
    let asked = 0;
    host.beforeFirstMount(() => {
      if (++asked === 1) host.root().rerender(Second);
      return ready ? undefined : { what: 'It', ready: wait.ready };
    });
    host.mount(First);
    expect(host.texts()).toEqual(['First baked']);
    ready = true;
    wait.resolve();
    expect(await uncaught(turn as () => Promise<void>)).toEqual([]);
    expect([host.texts(), asked]).toEqual([['Second app'], 3]);
  });

  test('a root that is updated and mounted while it asks is not mounted again', async () => {
    const host = await start();
    let asked = 0;
    const end = vi.fn();
    host.beforeFirstMount(() => {
      if (++asked > 1) return undefined;
      host.root().rerender(Second);
      return { what: 'It', ready: Promise.resolve(), end };
    });
    host.mount(First);
    expect(host.texts()).toEqual(['Second app']);
    expect(await uncaught(turn as () => Promise<void>)).toEqual([]);
    expect([host.texts(), asked, end.mock.calls.length]).toEqual([['Second app'], 2, 1]);
  });

  test('a root that ends while it asks is never mounted, and what it asked for is ended', async () => {
    for (const waits of [true, false]) {
      const host = await start();
      const end = vi.fn();
      host.beforeFirstMount(() => {
        host.root().dispose();
        return waits ? { what: 'It', ready: Promise.resolve(), end } : undefined;
      });
      host.mount(First);
      expect(await uncaught(turn as () => Promise<void>)).toEqual([]);
      expect([host.texts(), end.mock.calls.length]).toEqual([[], waits ? 1 : 0]);
    }
  });

  test('a root that ends or is updated while it asks takes the error of what it asked for', async () => {
    for (const end of [undefined, () => {}])
      for (const ends of [true, false]) {
        const host = await start();
        let asked = 0;
        host.beforeFirstMount(() => {
          if (++asked > 1) return undefined;
          if (ends) host.root().dispose();
          else host.root().rerender(Second);
          return { what: 'It', ready: Promise.reject(new Error('offline')), ...(end && { end }) };
        });
        expect(await uncaught(() => host.mount(First))).toEqual([]);
        expect(host.texts()).toEqual(ends ? [] : ['Second app']);
      }
  });

  test('a start after the mount does nothing', async () => {
    const mount = vi.fn();
    const { createFirstMount } = await import('../src/first-mount.js');
    const root = createFirstMount(mount);
    root.start();
    root.start();
    expect([mount.mock.calls.length, root.mounted, root.cancel()]).toEqual([1, true, false]);
  });

  test('bake dev mounts again in the turn in which the waiting root has ended', async () => {
    const host = await start({ dev: true });
    host.beforeFirstMount(() => ({ what: 'It', ready: deferred().ready }));
    host.mount(First);
    host.root().dispose();
    host.mount(Second);
    expect(host.texts()).toEqual(['Second app']);
  });
}
