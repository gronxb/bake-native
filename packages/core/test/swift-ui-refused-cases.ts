import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// A SwiftUI control shows what the app says, also when the app did not take the value of a tap. The host keeps the
// tapped value until a tree answers it. Each renderer runs these cases with the same page of its own: two `Host`s,
// the first with a `Toggle`, a `Picker`, a `TextField` and a `Text`, the second with a `Toggle` and a `TabView`.

export interface PageState {
  isOn?: boolean;
  onIsOnChange?: (isOn: boolean) => void;
  selection?: string | null;
  onSelectionChange?: (selection: string) => void;
  /** Of the `TabView` in the second `Host`. */
  tab?: string;
  onTabChange?: (tab: string) => void;
  note?: string;
  gone?: boolean;
  /** The first `Host` is not on the page. */
  away?: boolean;
}

export interface PageProps {
  first: PageState;
  /** Gives the test the setter of the page's state. */
  ready(set: (next: (state: PageState) => PageState) => void): void;
}

interface Tree {
  id: number;
  kind: string;
  props: Record<string, unknown>;
  text: string;
  children: Tree[];
  answered?: number;
}

const all = (tree: Tree): Tree[] => [tree, ...tree.children.flatMap(all)];
const find = (tree: Tree, kind: string) => all(tree).find((node) => node.kind === kind);

export function refusedValueCases(renderer: any, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());

  const settle = () => new Promise((done) => setTimeout(done, 5));

  const mount = async (first: PageState) => {
    const bn: any = createMockHost({ platform: 'ios' });
    const sent: { host: any; json: string }[] = [];
    const hosts: any[] = [];
    const { customPayload } = bn;
    bn.customPayload = (node: any, json: string) => {
      if (json.startsWith('{') && JSON.parse(json).kind === 'host') {
        if (!hosts.includes(node)) hosts.push(node);
        sent.push({ host: node, json });
      }
      customPayload(node, json);
    };
    vi.stubGlobal('__bn', bn);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const signal: any = createSignalSession(bn);
    const element = (id: number) => ({ id });
    const root = renderer.createRoot(
      {
        id: 'native',
        signal,
        updates: { classify: () => 'update' },
        hasPublicInstance: () => true,
        events: {
          classify: (name: string) =>
            /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
        },
        getPublicInstance: (_: unknown, id: number) => element(id),
        prepareBatch: (_: unknown, batch: object) => ({
          apply: () => signal.applyBatch(batch, root, element),
          abort() {},
        }),
      },
      { scheduleMicrotask: signal.scheduleAfterCommit },
    );
    signal.setHostContext(root, element);
    let setState: (next: (state: PageState) => PageState) => void = () => {};
    root.render(App, { first, ready: (set) => void (setState = set) } satisfies PageProps);
    await settle();
    const firstTrees = sent.splice(0).map((s) => JSON.parse(s.json) as Tree);
    const page = {
      firstTrees,
      set: (next: PageState) => setState((state) => ({ ...state, ...next })),
      /** The trees that the hosts got since the last look: which host, and the tree. */
      trees: () => sent.splice(0).map((s) => ({ host: hosts.indexOf(s.host), tree: JSON.parse(s.json) as Tree })),
      /** What the host sends for a tap. `change` is its number; a host of version 0.13.0 has none. */
      tap(kind: string, key: string, value: unknown, change?: number, host = 0, viewKey = bn.key(hosts[host])) {
        const target = find(firstTrees[host], kind)!;
        const envelope = { event: `${key}change`.toLowerCase(), payload: { [key]: value }, change };
        signal.dispatchFromNative(root, element, null, viewKey, 'swiftui', target.id, envelope);
      },
      close() {
        root.dispose?.();
        root.unmount?.();
        signal.dispose();
      },
    };
    return page;
  };

  test.each([
    ['toggle', 'isOn', true, false],
    ['toggle', 'isOn', false, true],
    ['picker', 'selection', 'name', 'date'],
    ['picker', 'selection', null, 'date'],
  ])('%s: a refused %s goes back to %s, with one tree', async (kind, key, said, tapped) => {
    const heard: unknown[] = [];
    const page = await mount({
      isOn: false,
      selection: 'name',
      [key]: said,
      onIsOnChange: (v) => heard.push(v),
      onSelectionChange: (v) => heard.push(v),
    });
    page.tap(kind, key, tapped, 1);
    await settle();
    expect(heard).toEqual([tapped]);
    const trees = page.trees();
    expect(trees.map((t) => [t.host, t.tree.answered])).toEqual([[0, 1]]);
    expect(find(trees[0].tree, kind)!.props[key]).toBe(said);
    page.close();
  });

  test.each([
    ['toggle', 'isOn', true],
    ['picker', 'selection', 'date'],
  ])('%s: a taken %s sends one tree, with the number of the tap', async (kind, key, tapped) => {
    const page = await mount({
      isOn: false,
      selection: 'name',
      onIsOnChange: (isOn) => page.set({ isOn }),
      onSelectionChange: (selection) => page.set({ selection }),
    });
    page.tap(kind, key, tapped, 1);
    await settle();
    const trees = page.trees();
    expect(trees.map((t) => [t.host, t.tree.answered])).toEqual([[0, 1]]);
    expect(find(trees[0].tree, kind)!.props[key]).toBe(tapped);
    page.close();
  });

  test('a listener that refuses the value and changes something else sends one tree', async () => {
    const page = await mount({ isOn: true, onIsOnChange: () => page.set({ note: 'kept' }) });
    page.tap('toggle', 'isOn', false, 1);
    await settle();
    const trees = page.trees();
    expect(trees.map((t) => t.tree.answered)).toEqual([1]);
    expect(find(trees[0].tree, 'toggle')!.props.isOn).toBe(true);
    expect(trees[0].tree.children.at(-1)!.text).toBe('kept');
    page.close();
  });

  test('two quick taps: each tree answers its own tap', async () => {
    let refuse = true;
    const page = await mount({ isOn: true, onIsOnChange: (isOn) => void (refuse || page.set({ isOn })) });
    page.tap('toggle', 'isOn', false, 1);
    refuse = false;
    page.tap('toggle', 'isOn', false, 2);
    await settle();
    const seen = page.trees().map((t) => [t.tree.answered, find(t.tree, 'toggle')!.props.isOn]);
    expect(seen).toEqual([
      [1, true],
      [2, false],
    ]);
    page.close();
  });

  test('a listener that answers later: the control goes back first and then takes the value', async () => {
    const page = await mount({
      isOn: false,
      onIsOnChange: async (isOn) => {
        await settle();
        page.set({ isOn });
      },
    });
    page.tap('toggle', 'isOn', true, 1);
    expect(page.trees().map((t) => find(t.tree, 'toggle')!.props.isOn)).toEqual([false]);
    await settle();
    await settle();
    expect(page.trees().map((t) => find(t.tree, 'toggle')!.props.isOn)).toEqual([true]);
    page.close();
  });

  test('a control that its own listener removes gets no answer of its own', async () => {
    const page = await mount({ isOn: false, onIsOnChange: () => page.set({ gone: true }) });
    page.tap('toggle', 'isOn', true, 1);
    await settle();
    const trees = page.trees();
    expect(trees.length).toBe(1);
    expect(find(trees[0].tree, 'toggle')).toBeUndefined();
    page.close();
  });

  test('a Host that the listener removes gets nothing more', async () => {
    const page = await mount({ isOn: false, onIsOnChange: () => page.set({ away: true }) });
    page.tap('toggle', 'isOn', true, 1);
    await settle();
    expect(page.trees()).toEqual([]);
    // The event of a view that nobody knows, for a control of a Host that is still there.
    expect(() => page.tap('toggle', 'isOn', false, 1, 1, 9999)).not.toThrow();
    expect(page.trees()).toEqual([]);
    page.close();
  });

  test('a listener that throws: the value goes back, and the error is still the one of the listener', async () => {
    const page = await mount({
      isOn: true,
      onIsOnChange() {
        throw new Error('of the listener');
      },
    });
    expect(() => page.tap('toggle', 'isOn', false, 1)).toThrow('of the listener');
    expect(page.trees().map((t) => [t.tree.answered, find(t.tree, 'toggle')!.props.isOn])).toEqual([[1, true]]);
    page.close();
  });

  test('a control without a listener goes back', async () => {
    const page = await mount({ isOn: true });
    page.tap('toggle', 'isOn', false, 1);
    await settle();
    expect(page.trees().map((t) => [t.tree.answered, find(t.tree, 'toggle')!.props.isOn])).toEqual([[1, true]]);
    page.close();
  });

  test.each([
    ['toggle', 'isOn', true, { isOn: false }],
    ['picker', 'selection', 'date', { selection: 'name' }],
  ])('%s without %s keeps its own value, until the app gives one', async (kind, key, tapped, given) => {
    const page = await mount({ isOn: true, selection: 'name', [key]: undefined });
    page.tap(kind, key, tapped, 1);
    await settle();
    expect(page.trees()).toEqual([]);
    page.set({ note: 'later' });
    await settle();
    const later = page.trees();
    expect(later.map((t) => t.tree.answered)).toEqual([1]);
    expect(key in find(later[0].tree, kind)!.props).toBe(false);
    page.set(given);
    await settle();
    expect(page.trees().map((t) => [t.tree.answered, find(t.tree, kind)!.props])).toEqual([
      [1, expect.objectContaining(given)],
    ]);
    page.close();
  });

  test('two Hosts and two roots: only the Host of the tap gets an answer', async () => {
    const page = await mount({ isOn: true });
    const other = await mount({ isOn: true });
    page.tap('toggle', 'isOn', false, 7, 1);
    await settle();
    expect(page.trees().map((t) => [t.host, t.tree.answered])).toEqual([[1, 7]]);
    expect(other.trees()).toEqual([]);
    page.set({ note: 'later' });
    await settle();
    expect(page.trees().map((t) => [t.host, t.tree.answered])).toEqual([[0, 0]]);
    page.close();
    other.close();
  });

  test('a Host that goes and comes back counts from the start', async () => {
    const page = await mount({ isOn: true });
    page.tap('toggle', 'isOn', false, 1);
    page.set({ away: true });
    await settle();
    expect(page.trees().map((t) => [t.host, t.tree.answered])).toEqual([[0, 1]]);
    page.set({ away: false });
    await settle();
    const back = page.trees();
    expect(back.map((t) => [t.host, t.tree.answered])).toEqual([[2, 0]]);
    page.firstTrees[2] = back[0].tree;
    page.tap('toggle', 'isOn', false, 1, 2);
    expect(page.trees().map((t) => [t.host, t.tree.answered])).toEqual([[2, 1]]);
    page.close();
  });

  test('a tree says 0 until the app has heard a change: a first tap that is on its way stays', async () => {
    const page = await mount({ isOn: true });
    expect(page.firstTrees.map((tree) => tree.answered)).toEqual([0, 0]);
    page.set({ note: 'sent before the tap was heard' });
    await settle();
    expect(page.trees().map((t) => t.tree.answered)).toEqual([0]);
    page.close();
  });

  test('a TabView: a refused tab goes back, and without selection it keeps its own', async () => {
    const page = await mount({ tab: 'one', onTabChange() {} });
    page.tap('tabview', 'selection', 'two', 1, 1);
    await settle();
    expect(page.trees().map((t) => [t.host, t.tree.answered, find(t.tree, 'tabview')!.props.selection])).toEqual([
      [1, 1, 'one'],
    ]);
    page.close();
    const own = await mount({});
    own.tap('tabview', 'selection', 'two', 1, 1);
    await settle();
    expect(own.trees()).toEqual([]);
    own.close();
  });

  test('a host of version 0.13.0 sends no number and gets no tree: it would drop the text that waits', async () => {
    const page = await mount({ isOn: true, onIsOnChange() {} });
    page.tap('textfield', 'text', 'typed');
    page.tap('toggle', 'isOn', false);
    await settle();
    expect(page.trees()).toEqual([]);
    page.close();
  });

  test('a TextField is not changed: a refused text sends no tree', async () => {
    const page = await mount({ isOn: true });
    page.tap('textfield', 'text', 'typed', 1);
    await settle();
    expect(page.trees()).toEqual([]);
    page.close();
  });
}
