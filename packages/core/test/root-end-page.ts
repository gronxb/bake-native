import { createElement as h, useEffect, useLayoutEffect, useState } from 'react';
import { loadPrimitives } from '../../octane/test/native-templates.ts';
import { octaneRenderer } from '../../octane/src/octane-renderer.js';
import { List, Modal, View } from '../../react/src/index.js';
import { reactRenderer } from '../../react/src/native-reconciler.js';
import { createRootEnd } from '../src/root-end.js';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';
import { TAG_ID } from '../src/signal/style-keys.js';

export const renderers = ['react', 'octane', 'plain'] as const;
export const places = ['view', 'modal', 'row'] as const;
export const hooks = ['effect', 'layout'] as const;
/** What a cleanup does besides writing its name. */
export const acts = ['nothing', 'throws', 'sets state', 'ends again'] as const;
/**
 * What happens to an effect before the end: nothing, it runs again, the app removes it, or its list row scrolls away
 * and comes back in the same native cell.
 */
export const pasts = ['kept', 'updated', 'removed', 'recycled'] as const;

export interface Effect {
  place: (typeof places)[number];
  hook: (typeof hooks)[number];
  act: (typeof acts)[number];
  past: (typeof pasts)[number];
}
/** One runtime: the effects of each root, in the order in which the roots were mounted. */
export interface History {
  renderer: (typeof renderers)[number];
  roots: Effect[][];
  /** The host ends the runtime a second time after the first. */
  twice: boolean;
}

interface Item extends Effect {
  id: string;
  version: number;
}
/** Rows without an effect, below the ones of the history: a list recycles cells only when it has more rows than cells. */
const below = Array.from({ length: 40 }, (_, i) => ({ id: `below ${i}` }));
interface PageApi {
  start(item: Item): () => void;
  rendered(): void;
  redraw?: () => void;
  below: typeof below;
}
interface Props {
  shown: boolean;
  items: Item[];
  page: PageApi;
}

function ReactItem({ item, page }: { item: Item; page: PageApi }) {
  useLayoutEffect(() => (item.hook === 'layout' ? page.start(item) : undefined), [item.version]);
  useEffect(() => (item.hook === 'effect' ? page.start(item) : undefined), [item.version]);
  return h(View);
}
function ReactPage({ items, page }: Omit<Props, 'shown'>) {
  const [, setTurn] = useState(0);
  page.redraw = () => setTurn((turn) => turn + 1);
  page.rendered();
  const at = (place: Effect['place']) => items.filter((item) => item.place === place);
  const show = (item: Item) => h(ReactItem, { key: item.id, item, page });
  return h(
    View,
    null,
    ...at('view').map(show),
    h(Modal, { visible: true }, ...at('modal').map(show)),
    h(List as any, {
      data: [...at('row'), ...page.below],
      itemHeight: 40,
      initialCount: 8,
      style: { height: 320 },
      keyExtractor: (item: Item) => item.id,
      renderItem: ({ item }: { item: Item }) => (item.place ? show(item) : null),
    }),
  );
}
const ReactApp = ({ shown, items, page }: Props) => (shown ? h(ReactPage, { items, page }) : null);

/** An app without a framework: it keeps its own cleanups and hands the runtime one `dispose()`. */
const plainRenderer = {
  createRoot() {
    const running = new Map<string, { version: number; stop: () => void }>();
    const stop = (id: string) => {
      const { stop } = running.get(id)!;
      running.delete(id);
      stop();
    };
    return {
      render(_: unknown, { shown, items, page }: Props) {
        const wanted = new Map(shown ? items.map((item) => [item.id, item]) : []);
        for (const [id, { version }] of [...running]) if (wanted.get(id)?.version !== version) stop(id);
        for (const item of wanted.values())
          if (!running.has(item.id)) running.set(item.id, { version: item.version, stop: page.start(item) });
      },
      dispose() {
        for (const id of [...running.keys()]) stop(id);
      },
    };
  },
};

const { App: OctaneApp } = await loadPrimitives('ios', '../test/root-end');
const kinds: Record<History['renderer'], [any, unknown]> = {
  react: [reactRenderer, ReactApp],
  octane: [octaneRenderer, OctaneApp],
  plain: [plainRenderer, null],
};

const message = (error: unknown) => (error as Error)?.message ?? String(error);
/** Real turns of the event loop: React runs its effects in a task of its own. */
const until = async (done: () => boolean, turns = 200) => {
  for (; turns > 0 && !done(); turns--) await new Promise((next) => setTimeout(next, 0));
};

/** The names of the effects that still run when the app has done everything before the end. */
export const runningAtEnd = ({ roots }: History) =>
  roots.map((effects, root) => effects.flatMap((e, i) => (e.past === 'removed' ? [] : [`${root}.${i}`])));

export interface Run {
  /** The cleanups that had run when the call returned, in order. */
  returned: string[];
  /** The cleanups that ran later. */
  late: string[];
  /** What the call itself threw. */
  thrown: string | null;
  errors: string[];
  /** Effects that started, renders and commits, all after the call began. */
  started: string[];
  renders: number;
  commits: number;
}

/** Mounts the roots of a history with the real renderer, lets the app do its part, then ends them. */
export async function run(history: History): Promise<Run> {
  const [renderer, App] = kinds[history.renderer];
  const log: Run = { returned: [], late: [], thrown: null, errors: [], started: [], renders: 0, commits: 0 };
  let ending = false;
  let returned = false;
  const active = new Set<string>();
  const report = (error: unknown) => void log.errors.push(message(error));
  const rootEnd = createRootEnd(report);
  const previous = (globalThis as any).__bn;
  const mounted = history.roots.map((effects, root) => {
    const bn: any = createMockHost();
    bn.platform = 'ios';
    const commit = bn.commit;
    bn.commit = (...args: unknown[]) => {
      if (ending) log.commits++;
      return commit.apply(bn, args);
    };
    (globalThis as any).__bn = bn;
    const signal: any = createSignalSession(bn);
    const element = (id: number) => ({ id });
    const own = renderer.createRoot(
      {
        id: 'native',
        signal,
        updates: { classify: () => 'update' },
        hasPublicInstance: () => true,
        // Core's own rule in host-runtime.js.
        events: {
          classify: (name: string) =>
            /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
        },
        getPublicInstance: (_: unknown, id: number) => element(id),
        prepareBatch: (_: unknown, batch: object) => ({
          apply: () => signal.applyBatch(batch, own, element),
          abort() {},
        }),
      },
      {
        // As on native, a microtask that throws is an error of the app, not of the runner.
        scheduleMicrotask: (work: () => void) =>
          signal.scheduleAfterCommit(() => {
            try {
              work();
            } catch (error) {
              report(error);
            }
          }),
        onUncaughtError: report,
      },
    );
    signal.setHostContext(own, element);
    rootEnd.add(own);
    const page: PageApi = {
      start(item) {
        active.add(item.id);
        if (ending) log.started.push(item.id);
        return () => {
          active.delete(item.id);
          if (!ending) return;
          (returned ? log.late : log.returned).push(item.id);
          if (item.act === 'throws') throw new Error(`cleanup ${item.id}`);
          if (item.act === 'sets state') page.redraw?.();
          if (item.act === 'ends again') rootEnd.end();
        };
      },
      rendered: () => void (ending && log.renders++),
      below,
    };
    const items = effects.map((effect, i): Item => ({ ...effect, id: `${root}.${i}`, version: 0 }));
    return { bn, signal, own, page, items };
  });
  type Mounted = (typeof mounted)[number];
  const render = (root: Mounted, shown: boolean) => {
    (globalThis as any).__bn = root.bn;
    root.own.render(App, { shown, items: [...root.items], page: root.page });
    root.signal.commitDirect?.();
  };
  const expected = () => mounted.flatMap(({ items }) => items.map(({ id }) => id));
  const settle = (away: string[] = []) =>
    until(
      () =>
        expected().every((id) => active.has(id) !== away.includes(id)) &&
        active.size === expected().length - away.length,
    );
  /** The host scrolls: its list shows another row in one of its cells. */
  const showRow = ({ bn, signal, own }: Mounted, cell: number, row: number) => {
    const find = (node: any): any => (node.kind === TAG_ID.List ? node : node.children.map(find).find(Boolean));
    signal.dispatchFromNative(
      own,
      (id: number) => ({ id }),
      null,
      bn.key(find(bn.root())),
      'bind',
      cell * 16777216 + row,
      '',
    );
  };
  try {
    for (const root of mounted) render(root, true);
    await settle();
    for (const root of mounted) {
      root.items = root.items
        .filter(({ past }) => past !== 'removed')
        .map((item) => (item.past === 'updated' ? { ...item, version: 1 } : item));
      render(root, true);
    }
    await settle();
    // An updated effect has the same name before and after, so give its second start its turns too.
    await until(() => false, 3);
    if (active.size !== expected().length) throw new Error(`the page did not settle: ${[...active]}`);
    for (const root of mounted) {
      const rows = root.items.filter(({ place }) => place === 'row');
      for (const [cell, { past }] of rows.entries())
        if (past === 'recycled')
          for (const row of [rows.length + 30, cell]) {
            showRow(root, cell, row);
            await settle(row === cell ? [] : [rows[cell].id]);
          }
    }
    ending = true;
    try {
      rootEnd.end();
    } catch (error) {
      log.thrown = message(error);
    }
    returned = true;
    await until(() => false, 3);
    if (history.twice)
      try {
        rootEnd.end();
      } catch (error) {
        log.thrown ??= message(error);
      }
    await until(() => false, 3);
    return log;
  } finally {
    ending = false;
    for (const { own, signal } of mounted) {
      try {
        own.dispose();
      } catch {}
      signal.dispose();
    }
    (globalThis as any).__bn = previous;
  }
}
