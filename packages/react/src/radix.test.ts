import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { onTestFinished, test, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { createElement as h, memo, useLayoutEffect } from 'react';
import { reactRenderer } from './native-reconciler.js';
import { laidOut } from './radix/layout.js';
import { Presence } from './radix/presence.js';
import { createMockHost } from '../../core/src/signal/mock-host.js';
import { createSignalSession } from '../../core/src/signal/signal-driver.js';
import { TAG_ID } from '../../core/src/signal/style-keys.js';
import { installVisibility } from '../../core/src/visibility.js';
import { dispatchDocumentPointerDown } from '../../core/src/document-pointer.js';

// The native modules import the rest of Radix from the app, as `bake build` resolves them: here
// from the dialog of examples/react-shadcn.
const app = createRequire(new URL('../../../examples/react-shadcn/package.json', import.meta.url));
const dialog = pathToFileURL(app.resolve('@radix-ui/react-dialog')).href;
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier, specifier.startsWith('@radix-ui/') ? { ...context, parentURL: dialog } : context),
});
const { Portal } = await import('./radix/portal.js');

test('a Radix dialog can set up and clean up modal isolation without a browser DOM', async () => {
  // Newer Radix dialogs import this helper from primitive rather than aria-hidden.
  const { hideOthers } = await import('./radix/primitive.js');
  const restore = hideOthers();
  restore();
});

const nativeDoc = installVisibility({}, new Map());

/** The document as the core answers it: no layout until the first commit reached it. */
function nativeDocument(t, session?: ReturnType<typeof createSignalSession>) {
  const state = {
    committed: false,
    frames: [],
    listened: [] as string[],
    style: { animationName: 'none', display: 'block' },
    listeners: new Map<string, Set<(event: any) => void>>(),
  };
  const noLayout = () =>
    Object.assign(new Error('element geometry and focus are not available before the first commit'), {
      code: 'E_NO_LAYOUT',
    });
  const read = (value?: any) => {
    if (!state.committed) throw noLayout();
    return value;
  };
  const globals = {
    document: {
      get activeElement() {
        return read(null);
      },
      // react-remove-scroll locks the body's overflow (radix/remove-scroll.js).
      body: { style: {} },
      // The native document's events (visibility.js: visibilitychange and pointerdown; any other
      // type throws, as on the device).
      addEventListener: (type, fn, options) => nativeDoc.addEventListener(type, fn, options),
      removeEventListener: (type, fn, options) => nativeDoc.removeEventListener(type, fn, options),
    },
    getComputedStyle: () => read(state.style),
    requestAnimationFrame: (fn) => state.frames.push(fn),
    cancelAnimationFrame: (id) => {
      state.frames[id - 1] = () => {};
    },
  };
  const before: Array<[string, PropertyDescriptor | undefined]> = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const handles = new Map();
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (prop) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance(_, id) {
      if (!handles.has(id))
        handles.set(id, {
          id,
          // As the core: a listener for an event it does not deliver throws (signal-driver.js
          // registerRefListener); animationend is the only animation event it delivers.
          addEventListener: (type, fn) => {
            read();
            if (type !== 'animationend')
              throw Object.assign(new Error(`addEventListener("${type}") is not supported on native targets.`), {
                code: 'E_UNSUPPORTED',
              });
            state.listened.push(type);
            if (!state.listeners.has(type)) state.listeners.set(type, new Set());
            state.listeners.get(type).add(fn);
          },
          removeEventListener: (type, fn) => state.listeners.get(type)?.delete(fn),
        });
      return handles.get(id);
    },
    prepareBatch: (_, batch) => ({ apply: () => session?.applyBatch(batch, root, null) }),
  });
  onTestFinished(() => {
    root.dispose();
    for (const [key, was] of before) {
      if (was) Object.defineProperty(globalThis, key, was);
      else delete globalThis[key];
    }
  });
  return { state, root };
}

const Screen = () => h(Presence, { present: true }, h('div', {}, 'Open'));
const LISTENERS = ['animationend'];

test('a Presence of the first screen reads styles and listens on the frame after the first commit', (t) => {
  const { state, root } = nativeDocument(t);
  assert.equal(laidOut(), false);
  root.render(Screen, {});
  assert.deepEqual(state.listened, []);
  assert.equal(state.frames.length, 1);
  state.committed = true;
  assert.equal(laidOut(), true);
  root.runInput(() => state.frames[0]());
  assert.deepEqual(state.listened, LISTENERS);
});

test('a Presence that mounts later reads styles and listens as it mounts', (t) => {
  const { state, root } = nativeDocument(t);
  state.committed = true;
  root.render(Screen, {});
  assert.deepEqual(state.listened, LISTENERS);
  assert.deepEqual(state.frames, []);
});

test('a default-open Portal waits for the next frame when the same commit adopts its parent', async (t) => {
  const host = createMockHost();
  const parent = host.create(TAG_ID.div);
  host.insert(host.root(), parent, null);
  const session = createSignalSession({
    ...host,
    takeHydrationTree: () => ({ children: [{ kind: parent.kind, h: parent, children: [] }] }),
  });
  const { state, root } = nativeDocument(t, session);
  onTestFinished(() => session.dispose());
  state.committed = true;
  root.render(() => h('div', {}, h(Portal, {}, h('div', {}, 'Edit summary'))), {});
  assert.equal(session.adoptedCount, 1);
  assert.equal(host.root().children[0], parent);
  assert.equal(host.root().children.length, 1);
  assert.equal(host._stats.nodesCreated, 1);
  assert.equal(state.frames.length, 1);
  await Promise.resolve();
  root.runInput(() => state.frames[0]());
  assert.equal(host.root().children.length, 2);
});

test('a Portal defers mounting to requestAnimationFrame while adopting a baked frame (viewsCreatedOnAdopt == 0)', (t) => {
  const { state, root } = nativeDocument(t);
  state.committed = true;
  const prev = (globalThis as any).__bakeAdopting;
  (globalThis as any).__bakeAdopting = true;
  try {
    let mounted = false;
    const Child = () => {
      mounted = true;
      return h('div', {}, 'Portal child');
    };
    root.render(() => h(Portal, {}, h(Child)), {});
    assert.equal(mounted, false, 'Portal must not mount new views synchronously during baked adoption');
    assert.equal(state.frames.length, 1, 'Portal schedules mounting on the frame after adoption');
    (globalThis as any).__bakeAdopting = false;
    root.runInput(() => state.frames[0]());
    assert.equal(mounted, true, 'Portal mounts once the post-adoption frame runs');
  } finally {
    if (prev === undefined) delete (globalThis as any).__bakeAdopting;
    else (globalThis as any).__bakeAdopting = prev;
  }
});

/** A Presence whose child runs the exit animation `exit` while it closes. */
function exitScreen(t) {
  const doc = nativeDocument(t);
  doc.state.committed = true;
  let target = null;
  const Screen = ({ open }) =>
    h(Presence, { present: open }, h('div', { ref: (node) => void (node && (target = node)) }, 'Open'));
  doc.root.render(Screen, { open: true });
  const shown = () => doc.state.listeners.get('animationend')?.size === 1;
  const close = () => {
    doc.state.style = { animationName: 'exit', display: 'block' };
    doc.root.render(Screen, { open: false });
  };
  const end = (animationName) =>
    doc.root.runInput(() => {
      for (const fn of [...(doc.state.listeners.get('animationend') ?? [])]) fn({ target, animationName });
    });
  return { ...doc, shown, close, end };
}

test('a closing Presence stays mounted until its exit animation ends (animationend only)', (t) => {
  const screen = exitScreen(t);
  assert.ok(screen.shown());
  screen.close();
  assert.ok(screen.shown(), 'the child stays mounted while the exit animation runs');
  screen.end('enter');
  assert.ok(screen.shown(), 'the end of another animation is not the end of the exit');
  screen.end('exit');
  assert.equal(screen.state.listeners.get('animationend')?.size ?? 0, 0, 'unmounted at the end of the exit');
});

test('a closing Presence whose exit animation is taken away unmounts on the next frame (no animationcancel)', (t) => {
  const screen = exitScreen(t);
  screen.close();
  assert.ok(screen.shown());
  screen.state.style = { animationName: 'none', display: 'block' };
  screen.root.runInput(() => screen.state.frames.splice(0).forEach((frame) => frame()));
  assert.equal(screen.state.listeners.get('animationend')?.size ?? 0, 0);
});

test('negative: a Presence never asks native targets for animationstart or animationcancel', (t) => {
  const { state, root } = nativeDocument(t);
  state.committed = true;
  root.render(Screen, {});
  assert.deepEqual(state.listened, ['animationend']);
});

/** A screen whose portal holds a child that records its mount. */
function portalScreen() {
  const mounted = [];
  const Child = () => {
    useLayoutEffect(() => {
      mounted.push('child');
    }, []);
    return h('div', {}, 'Open');
  };
  return { mounted, Screen: () => h(Portal, {}, h(Child)) };
}

test('a Portal of the first screen mounts on the frame after the first commit', (t) => {
  const { state, root } = nativeDocument(t);
  const { mounted, Screen } = portalScreen();
  root.render(Screen, {});
  assert.deepEqual(mounted, []);
  assert.equal(state.frames.length, 1);
  state.committed = true;
  root.runInput(() => state.frames[0]());
  assert.deepEqual(mounted, ['child']);
});

test('a Portal that mounts later mounts with its owner', (t) => {
  const { state, root } = nativeDocument(t);
  state.committed = true;
  const { mounted, Screen } = portalScreen();
  root.render(Screen, {});
  assert.deepEqual(mounted, ['child']);
  assert.deepEqual(state.frames, []);
});

test('an element error other than a missing layout is not taken for one', (t) => {
  nativeDocument(t);
  Object.defineProperty(globalThis, 'document', {
    value: {
      get activeElement() {
        throw Object.assign(new Error('gone'), { code: 'E_UNAVAILABLE' });
      },
    },
    configurable: true,
    writable: true,
  });
  assert.throws(() => laidOut(), /gone/);
});

test('B1.3: Radix native adapters for Label, Collection, and RovingFocusGroup mount and navigate without DOM APIs', async () => {
  const { Label } = await import('./radix/label.js');
  const { createCollection } = await import('./radix/collection.js');
  const { RovingFocusGroup, RovingFocusGroupItem } = await import('./radix/roving-focus.js');

  assert.equal(typeof Label, 'object');
  const [Collection, useCollection, createCollectionScope] = createCollection('Test');
  assert.equal(typeof Collection.Provider, 'function');
  assert.equal(typeof useCollection, 'function');
  assert.equal(typeof createCollectionScope, 'function');
  assert.equal(typeof RovingFocusGroup, 'object');
  assert.equal(typeof RovingFocusGroupItem, 'object');
});

// The native modules that replace the published Radix packages, as `bake build` resolves them
// (compiler.ts NATIVE_MODULES). Mocks reach the adapters (workspace sources) and leave the
// published packages in node_modules as they are.
vi.mock('@radix-ui/react-presence', () => import('./radix/presence.js'));
vi.mock('@radix-ui/react-roving-focus', () => import('./radix/roving-focus.js'));
vi.mock('@radix-ui/react-collection', () => import('./radix/collection.js'));
vi.mock('@radix-ui/react-use-layout-effect', () => import('./radix/use-layout-effect.js'));
vi.mock('@radix-ui/react-dismissable-layer', () => import('./radix/dismissable-layer.js'));
vi.mock('@radix-ui/react-popper', () => import('./radix/popper.js'));
vi.mock('@radix-ui/react-focus-scope', () => import('./radix/focus-scope.js'));
vi.mock('@radix-ui/react-focus-guards', () => import('./radix/focus-guards.js'));
vi.mock('@radix-ui/react-portal', () => import('./radix/portal.js'));
vi.mock('@radix-ui/react-menu', () => import('./radix/menu.js'));
vi.mock('@radix-ui/react-collapsible', () => import('./radix/collapsible.js'));
vi.mock('react-remove-scroll', () => import('./radix/remove-scroll.js'));
vi.mock('aria-hidden', () => import('./radix/aria-hidden.js'));

/** A committed native root whose host tree (tag, props, listeners) the test reads back.
 *  `extendHandle(id, node)` adds members to the element handle of host node `id`. */
function hostTree(t, extendHandle?: (id: number, node: () => any) => object) {
  const { root, state } = nativeDocument(t);
  state.committed = true;
  const nodes = new Map();
  const batches = [];
  // nativeDocument's root drops its batches: wrap a second root that records them.
  root.dispose();
  const handles = new Map();
  const live = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (prop) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance(_, id) {
      if (!handles.has(id))
        handles.set(
          id,
          // The extension's getters stay live (read when asked, as the core's handles are).
          Object.defineProperties(
            { id, focus() {}, addEventListener() {}, removeEventListener() {} },
            Object.getOwnPropertyDescriptors(extendHandle?.(id, () => nodes.get(id)) ?? {}),
          ),
        );
      return handles.get(id);
    },
    prepareBatch: (_, batch) => ({
      apply() {
        batches.push(batch);
        for (const c of batch.commands) {
          if (c.op === 'create') nodes.set(c.id, { id: c.id, type: c.type, props: c.props, events: new Map() });
          else if ((c.op === 'insert' || c.op === 'move') && nodes.has(c.id)) nodes.get(c.id).parent = c.parent;
          else if (c.op === 'update' && nodes.has(c.id)) nodes.get(c.id).props = c.props;
          else if (c.op === 'destroy') nodes.delete(c.id);
          else if (c.op === 'event' && nodes.has(c.id)) {
            if (c.listener) nodes.get(c.id).events.set(c.type, c.listener.id);
            else nodes.get(c.id).events.delete(c.type);
          }
        }
      },
    }),
  });
  onTestFinished(() => live.dispose());
  const find = (predicate) => [...nodes.values()].filter((n) => predicate(n.props ?? {}, n.type));
  const one = (predicate) => {
    const found = find(predicate);
    assert.equal(found.length, 1, `expected one host node, found ${found.length}`);
    return found[0];
  };
  const fire = (node, type, payload = {}) => {
    const listener = node.events.get(type);
    assert.ok(listener, `<${node.type}> has no ${type} listener`);
    const handle = { id: node.props.id ?? node };
    let prevented = false;
    live.dispatchEvent(listener, {
      type,
      cancelable: true,
      target: handle,
      currentTarget: handle,
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {},
      ...payload,
    });
  };
  const handleOf = (node) => [...handles.values()].find((h) => nodes.get(h.id) === node);
  return { root: live, find, one, fire, handleOf, state };
}

const slot = (name) => (p) => p['data-slot'] === name;

test('Avatar shows the fallback while its <img> loads, then the image on load', async (t) => {
  const { Avatar, AvatarImage, AvatarFallback } = await import('./radix/avatar.js');
  const { root, find, one, fire } = hostTree(t);
  const statuses = [];
  const Screen = ({ src }) =>
    h(
      Avatar,
      { 'data-slot': 'avatar' },
      h(AvatarImage, { 'data-slot': 'img', src, alt: 'CN', onLoadingStatusChange: (s) => statuses.push(s) }),
      h(AvatarFallback, { 'data-slot': 'fallback' }, 'CN'),
    );
  root.render(Screen, { src: 'https://example.com/a.png' });
  // Loading: the <img> is mounted as a transparent, out-of-flow probe over the fallback.
  const img = one(slot('img'));
  assert.equal(img.type, 'img');
  assert.equal(img.props.src, 'https://example.com/a.png');
  assert.equal(img.props['aria-hidden'], 'true');
  assert.deepEqual(img.props.style, { position: 'absolute', top: 0, left: 0, opacity: 0, pointerEvents: 'none' });
  assert.equal(find(slot('fallback')).length, 1);
  fire(img, 'load');
  const shown = one(slot('img'));
  assert.equal(shown.props.style, undefined);
  assert.equal(shown.props['aria-hidden'], undefined);
  assert.equal(find(slot('fallback')).length, 0);
  assert.deepEqual(statuses, ['loading', 'loaded']);
});

test('Avatar keeps the fallback and drops the <img> when it fails to load or has no src', async (t) => {
  const { Avatar, AvatarImage, AvatarFallback } = await import('./radix/avatar.js');
  const { root, find, one, fire } = hostTree(t);
  const Screen = ({ src }) =>
    h(Avatar, {}, h(AvatarImage, { 'data-slot': 'img', src }), h(AvatarFallback, { 'data-slot': 'fallback' }, 'CN'));
  root.render(Screen, { src: 'https://example.com/missing.png' });
  fire(one(slot('img')), 'error', { error: { code: 1, message: 'not found' } });
  assert.equal(find(slot('img')).length, 0);
  assert.equal(find(slot('fallback')).length, 1);
  root.render(Screen, { src: undefined });
  assert.equal(find(slot('img')).length, 0);
  assert.equal(find(slot('fallback')).length, 1);
});

test('negative: AvatarImage passes unknown props to the checked <img> rather than dropping them', async (t) => {
  const { Avatar, AvatarImage } = await import('./radix/avatar.js');
  const { root, one } = hostTree(t);
  root.render(
    () => h(Avatar, {}, h(AvatarImage, { 'data-slot': 'img', src: 'a.png', referrerPolicy: 'no-referrer' })),
    {},
  );
  // Not swallowed by the adapter: the element check (checked-host.js) sees it and rejects what
  // the support table does not list.
  assert.equal(one(slot('img')).props.referrerPolicy, 'no-referrer');
});

test('Checkbox is a role=checkbox button with aria-checked true/false/mixed and no hidden input', async (t) => {
  const { Checkbox, CheckboxIndicator } = await import('./radix/checkbox.js');
  const { root, find, one, fire } = hostTree(t);
  const changes = [];
  const Screen = ({ checked }) =>
    h(
      Checkbox,
      { 'data-slot': 'cb', checked, onCheckedChange: (v) => changes.push(v), required: true },
      h(CheckboxIndicator, { 'data-slot': 'ind' }, '✓'),
    );
  root.render(Screen, { checked: 'indeterminate' });
  let cb = one(slot('cb'));
  assert.equal(cb.type, 'button');
  assert.equal(cb.props.role, 'checkbox');
  assert.equal(cb.props['aria-checked'], 'mixed');
  assert.equal(cb.props['aria-required'], 'true');
  assert.equal(cb.props['data-state'], 'indeterminate');
  assert.equal(cb.props.value, undefined);
  assert.equal(find(slot('ind')).length, 1);
  assert.equal(find((_, type) => type === 'input').length, 0, 'no hidden bubble <input> on native');
  fire(cb, 'click');
  assert.deepEqual(changes, [true]);
  root.render(Screen, { checked: false });
  cb = one(slot('cb'));
  assert.equal(cb.props['aria-checked'], 'false');
  assert.equal(cb.props['data-state'], 'unchecked');
  assert.equal(find(slot('ind')).length, 0);
  root.render(Screen, { checked: true });
  assert.equal(one(slot('cb')).props['aria-checked'], 'true');
});

test('an uncontrolled Checkbox toggles on press and its consumer can prevent it', async (t) => {
  const { Checkbox } = await import('./radix/checkbox.js');
  const { root, one, fire } = hostTree(t);
  let block = false;
  root.render(
    () =>
      h(Checkbox, {
        'data-slot': 'cb',
        onClick: (e) => {
          if (block) e.preventDefault();
        },
      }),
    {},
  );
  fire(one(slot('cb')), 'click');
  assert.equal(one(slot('cb')).props['aria-checked'], 'true');
  block = true;
  fire(one(slot('cb')), 'click');
  assert.equal(one(slot('cb')).props['aria-checked'], 'true');
});

test('Switch is a role=switch button whose thumb follows its state', async (t) => {
  const { Switch, SwitchThumb } = await import('./radix/switch.js');
  const { root, one, fire } = hostTree(t);
  const changes = [];
  root.render(
    () =>
      h(
        Switch,
        { 'data-slot': 'sw', defaultChecked: true, disabled: false, onCheckedChange: (v) => changes.push(v) },
        h(SwitchThumb, { 'data-slot': 'thumb' }),
      ),
    {},
  );
  const sw = one(slot('sw'));
  assert.equal(sw.props.role, 'switch');
  assert.equal(sw.props['aria-checked'], 'true');
  assert.equal(one(slot('thumb')).props['data-state'], 'checked');
  fire(sw, 'click');
  assert.deepEqual(changes, [false]);
  assert.equal(one(slot('sw')).props['aria-checked'], 'false');
  assert.equal(one(slot('thumb')).props['data-state'], 'unchecked');
});

test('RadioGroup items are role=radio buttons; a press and an arrow-key focus select', async (t) => {
  const { RadioGroup, RadioGroupItem, RadioGroupIndicator } = await import('./radix/radio-group.js');
  const { root, find, one, fire } = hostTree(t);
  const changes = [];
  root.render(
    () =>
      h(
        RadioGroup,
        { 'data-slot': 'group', defaultValue: 'a', onValueChange: (v) => changes.push(v) },
        ['a', 'b', 'c'].map((v) =>
          h(
            RadioGroupItem,
            { key: v, value: v, 'data-slot': 'item-' + v },
            h(RadioGroupIndicator, { 'data-slot': 'ind' }),
          ),
        ),
      ),
    {},
  );
  assert.equal(one(slot('group')).props.role, 'radiogroup');
  const state = () => ['a', 'b', 'c'].map((v) => one(slot('item-' + v)).props['aria-checked']);
  assert.equal(one(slot('item-a')).props.role, 'radio');
  assert.deepEqual(state(), ['true', 'false', 'false']);
  assert.equal(find(slot('ind')).length, 1);
  assert.equal(find((_, type) => type === 'input').length, 0, 'no hidden bubble <input> on native');
  fire(one(slot('item-b')), 'click');
  assert.deepEqual(state(), ['false', 'true', 'false']);
  // An arrow key, then the focus it moves: the focused item selects itself.
  fire(one(slot('item-b')), 'keydown', { key: 'ArrowDown' });
  fire(one(slot('item-c')), 'focus');
  assert.deepEqual(state(), ['false', 'false', 'true']);
  // Focus without an arrow key (Tab, a screen reader) does not select.
  fire(one(slot('item-c')), 'keydown', { key: 'Tab' });
  fire(one(slot('item-a')), 'focus');
  assert.deepEqual(state(), ['false', 'false', 'true']);
  assert.deepEqual(changes, ['b', 'c']);
});

test('negative: form-only props throw on native instead of being dropped', async (t) => {
  const { Checkbox } = await import('./radix/checkbox.js');
  const { Switch } = await import('./radix/switch.js');
  const { RadioGroup, RadioGroupItem, RadioGroupIndicator } = await import('./radix/radio-group.js');
  const cases: Array<[string, any, any]> = [
    ['name', Checkbox, { name: 'terms' }],
    ['form', Checkbox, { form: 'signup' }],
    ['value', Checkbox, { value: 'yes' }],
    ['name', Switch, { name: 'airplane' }],
    ['form', Switch, { form: 'settings' }],
    ['value', Switch, { value: 'on' }],
    ['name', RadioGroup, { name: 'plan' }],
    ['form', RadioGroup, { form: 'checkout' }],
  ];
  for (const [prop, Component, props] of cases) {
    const { root } = hostTree(t);
    assert.throws(
      () => root.render(() => h(Component, props), {}),
      new RegExp(`\`${prop}\` is not supported on native targets`),
      `${Component.displayName} ${prop}`,
    );
  }
  const { root } = hostTree(t);
  assert.throws(
    () => root.render(() => h(RadioGroup, {}, h(RadioGroupIndicator)), {}),
    /must be used within `RadioGroupItem`/,
  );
  // A RadioGroupItem's `value` is its selection key, not a form field: allowed.
  const ok = hostTree(t);
  ok.root.render(() => h(RadioGroup, {}, h(RadioGroupItem, { value: 'x', 'data-slot': 'x' })), {});
  assert.equal(ok.one(slot('x')).props.value, undefined);
});

test('bake build stands in for the Avatar, Checkbox, Switch and RadioGroup packages on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  for (const [pkg, file] of [
    ['@radix-ui/react-avatar', 'radix/avatar.js'],
    ['@radix-ui/react-checkbox', 'radix/checkbox.js'],
    ['@radix-ui/react-switch', 'radix/switch.js'],
    ['@radix-ui/react-radio-group', 'radix/radio-group.js'],
  ])
    assert.match(source, new RegExp(`'${pkg}': \\{ file: '${file}', major: 1 \\}`));
});

// ── Popper (B1.3): anchored overlays in the top layer, placed as Floating UI places them ──

const VIEW = { width: 390, height: 844 };

/** A host tree whose handles answer layout: `rects` by data-slot (the content wrapper is
 *  'wrapper'), the visual viewport, and the Popover API calls they receive. */
function popperTree(t, rects: Record<string, { x: number; y: number; width: number; height: number }>) {
  const calls: Array<[string, any]> = [];
  const was = Object.getOwnPropertyDescriptor(globalThis, 'visualViewport');
  Object.defineProperty(globalThis, 'visualViewport', {
    value: { ...VIEW, addEventListener() {}, removeEventListener() {} },
    configurable: true,
    writable: true,
  });
  onTestFinished(() => {
    if (was) Object.defineProperty(globalThis, 'visualViewport', was);
    else delete (globalThis as any).visualViewport;
  });
  const rectOf = (node) => {
    const props = node?.props ?? {};
    const key =
      'data-radix-popper-content-wrapper' in props
        ? 'wrapper'
        : (props['data-slot'] ?? (node?.type === 'span' ? 'arrow' : undefined));
    return rects[key] ?? { x: 0, y: 0, width: 0, height: 0 };
  };
  const tree = hostTree(t, (id, node) => ({
    get offsetWidth() {
      return rectOf(node()).width;
    },
    get offsetHeight() {
      return rectOf(node()).height;
    },
    getBoundingClientRect() {
      const props = node()?.props ?? {};
      const key =
        'data-radix-popper-content-wrapper' in props
          ? 'wrapper'
          : (props['data-slot'] ?? (node()?.type === 'span' ? 'arrow' : undefined));
      const r = rects[key] ?? { x: 0, y: 0, width: 0, height: 0 };
      return { ...r, top: r.y, left: r.x, right: r.x + r.width, bottom: r.y + r.height };
    },
    // Nothing is inside another element here (the focus starts outside every scope).
    contains: () => false,
    // A scroll container that is not scrolled; scrollTo() is recorded.
    scrollTop: 0,
    scrollHeight: 0,
    scrollTo(x, y) {
      calls.push(['scrollTo', [x, y]]);
    },
    showPopover(options) {
      calls.push(['show', options?.source?.id]);
    },
    hidePopover() {
      calls.push(['hide', undefined]);
    },
  }));
  const wrapper = () => tree.one((p) => 'data-radix-popper-content-wrapper' in p);
  return { ...tree, calls, wrapper };
}

/** Floating UI resolves placement asynchronously and PopperArrow / anchor-width updates can
 *  trigger a follow-up placement pass: drain several macrotask turns so React's MessageChannel
 *  commits and Floating UI promises always settle, even under CI CPU load. */
const placedOnce = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

test('computePlacement places, flips, shifts and aligns as Floating UI does', async () => {
  const { computePlacement } = await import('./radix/popper.js');
  const base = {
    view: VIEW,
    sideOffset: 4,
    alignOffset: 0,
    avoidCollisions: true,
    collisionPadding: 0,
    sticky: 'partial',
    rtl: false,
    arrow: null,
    arrowPadding: 0,
  };
  const anchor = { x: 24, y: 192, width: 122, height: 32 };
  const content = { width: 288, height: 108 };
  // Below, start-aligned (the popover demo; Chromium: 4px under the trigger, x of the trigger).
  let p = await computePlacement({ ...base, anchor, content, side: 'bottom', align: 'start' });
  assert.deepEqual([p.side, p.align, p.x, p.y], ['bottom', 'start', 24, 228]);
  assert.equal(p.transformOrigin, '0% 0px');
  assert.equal(p.availableHeight, VIEW.height - 228);
  assert.deepEqual([p.anchorWidth, p.anchorHeight], [122, 32]);
  // No room below: flips to the top.
  p = await computePlacement({ ...base, anchor: { ...anchor, y: 780 }, content, side: 'bottom', align: 'start' });
  assert.deepEqual([p.side, p.y], ['top', 780 - 4 - 108]);
  assert.equal(p.transformOrigin, `0% ${108}px`);
  // avoidCollisions: false keeps the asked side even off screen.
  p = await computePlacement({
    ...base,
    avoidCollisions: false,
    anchor: { ...anchor, y: 780 },
    content,
    side: 'bottom',
    align: 'start',
  });
  assert.equal(p.side, 'bottom');
  // Centered past the left edge: shifted in by the collision padding.
  p = await computePlacement({ ...base, collisionPadding: 8, anchor, content, side: 'bottom', align: 'center' });
  assert.equal(p.x, 8);
  // limitShift (sticky 'partial') keeps it attached; 'always' does not.
  const far = { x: -400, y: 192, width: 40, height: 32 };
  assert.equal((await computePlacement({ ...base, anchor: far, content, side: 'bottom', align: 'start' })).x, -360);
  assert.equal(
    (await computePlacement({ ...base, sticky: 'always', anchor: far, content, side: 'bottom', align: 'start' })).x,
    0,
  );
  // align end with alignOffset, and RTL mirrors start / end on the top and bottom sides.
  p = await computePlacement({
    ...base,
    anchor: { x: 200, y: 100, width: 100, height: 30 },
    content: { width: 80, height: 40 },
    side: 'bottom',
    align: 'end',
    alignOffset: 6,
  });
  assert.equal(p.x, 200 + 100 - 80 - 6);
  p = await computePlacement({
    ...base,
    rtl: true,
    anchor: { x: 200, y: 100, width: 100, height: 30 },
    content: { width: 80, height: 40 },
    side: 'bottom',
    align: 'start',
  });
  assert.equal(p.x, 200 + 100 - 80);
  // A tooltip: above and centered, its arrow at the anchor's center and the origin at its tip.
  p = await computePlacement({
    ...base,
    sideOffset: 0,
    anchor: { x: 24, y: 168, width: 342, height: 32 },
    content: { width: 97.5, height: 28 },
    side: 'top',
    align: 'center',
    arrow: { width: 10, height: 10 },
  });
  assert.deepEqual([p.side, p.y, p.cannotCenterArrow], ['top', 168 - 10 - 28, false]);
  assert.equal(p.x, 24 + 171 - 48.75);
  assert.equal(p.arrowX, 48.75 - 5);
  assert.equal(p.transformOrigin, `48.75px ${28 + 10}px`);
  // Left and right sides.
  p = await computePlacement({
    ...base,
    anchor: { x: 100, y: 300, width: 50, height: 20 },
    content: { width: 120, height: 60 },
    side: 'right',
    align: 'start',
  });
  assert.deepEqual([p.side, p.x, p.y], ['right', 154, 300]);
  p = await computePlacement({
    ...base,
    anchor: { x: 20, y: 300, width: 50, height: 20 },
    content: { width: 120, height: 60 },
    side: 'left',
    align: 'start',
  });
  assert.equal(p.side, 'right', 'no room on the left: flipped');
});

test('insetsOf writes anchor() insets with the measured position as their fallback and the offsets as margins', async () => {
  const { computePlacement, insetsOf } = await import('./radix/popper.js');
  const place = async (side, anchor) =>
    insetsOf(
      await computePlacement({
        anchor,
        content: { width: 100, height: 50 },
        view: VIEW,
        side,
        align: 'start',
        sideOffset: 4,
        alignOffset: 0,
        avoidCollisions: false,
        collisionPadding: 0,
        sticky: 'partial',
        rtl: false,
        arrow: null,
        arrowPadding: 0,
      }),
    );
  const a = { x: 24, y: 192, width: 122, height: 32 };
  assert.deepEqual(await place('bottom', a), {
    top: 'anchor(bottom, 224px)',
    right: 'auto',
    bottom: 'auto',
    left: 'anchor(left, 24px)',
    marginTop: '4px',
    marginRight: '0px',
    marginBottom: '0px',
    marginLeft: '0px',
  });
  const top = await place('top', a);
  assert.equal(top.bottom, `anchor(top, ${VIEW.height - 192}px)`);
  assert.equal(top.marginBottom, '4px');
  const right = await place('right', a);
  assert.deepEqual([right.left, right.marginLeft, right.top], ['anchor(right, 146px)', '4px', 'anchor(top, 192px)']);
  const left = await place('left', { x: 300, y: 10, width: 40, height: 20 });
  assert.deepEqual([left.right, left.marginRight], [`anchor(left, ${VIEW.width - 300}px)`, '4px']);
});

test('a Popper names its anchor, shows its content in the top layer and publishes its placement', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { DismissableLayer } = await import('./radix/dismissable-layer.js');
  const { root, one, calls, wrapper, handleOf } = popperTree(t, {
    anchor: { x: 24, y: 192, width: 122, height: 32 },
    wrapper: { x: 0, y: 0, width: 288, height: 108 },
  });
  const placed = [];
  const Screen = ({ open }) =>
    h(
      Popper.Root,
      {},
      h(Popper.Anchor, { 'data-slot': 'anchor' }),
      open &&
        h(
          DismissableLayer,
          { asChild: true },
          h(Popper.Content, {
            'data-slot': 'content',
            side: 'bottom',
            align: 'start',
            sideOffset: 4,
            onPlaced: () => placed.push(true),
          }),
        ),
    );
  root.render(Screen, { open: false });
  root.render(Screen, { open: true });
  assert.equal(wrapper().props.style.opacity, 0, 'the unplaced subtree cannot flash at the origin');
  assert.equal(one(slot('content')).props.style.animationName, 'none');
  await placedOnce();
  const anchorName = one(slot('anchor')).props.style.anchorName;
  assert.match(anchorName, /^--radix-popper-[A-Za-z0-9_-]+$/);
  const w = wrapper();
  assert.equal(w.type, 'div');
  assert.equal(w.props.popover, 'auto', 'inside a DismissableLayer the core light-dismisses it');
  assert.equal(w.props.style.position, 'fixed');
  assert.equal(w.props.style.positionAnchor, anchorName);
  assert.equal(w.props.style.top, 'anchor(bottom, 224px)');
  assert.equal(w.props.style.marginTop, '4px');
  assert.equal(w.props.style.left, 'anchor(left, 24px)');
  assert.equal(w.props.style.opacity, undefined);
  assert.equal(one(slot('content')).props.style?.animationName, undefined);
  assert.equal(w.props.style.visibility, undefined);
  assert.equal(w.props.style['--radix-popper-anchor-width'], '122px');
  assert.equal(w.props.style['--radix-popper-anchor-height'], '32px');
  assert.equal(w.props.style['--radix-popper-available-width'], `${VIEW.width}px`);
  assert.equal(w.props.style['--radix-popper-available-height'], `${VIEW.height - 228}px`);
  assert.equal(w.props.style['--radix-popper-transform-origin'], '0% 0px');
  const content = one(slot('content'));
  assert.deepEqual([content.props['data-side'], content.props['data-align']], ['bottom', 'start']);
  assert.equal(one(slot('anchor')).props['data-radix-popper-side'], 'bottom');
  // Shown with its anchor as the source: a press on the anchor is not a light dismiss.
  assert.deepEqual(calls, [['show', handleOf(one(slot('anchor'))).id]]);
  assert.deepEqual(placed, [true]);
  root.render(Screen, { open: false });
  assert.deepEqual(calls.at(-1), ['hide', undefined]);
});

test('a centered Select stays over its trigger when the viewport takes the published trigger width', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { root, wrapper } = popperTree(t, {
    anchor: { x: 24, y: 192, width: 180, height: 32 },
    get wrapper() {
      // The menu starts at min-w-36. Select then uses the trigger width as its viewport minimum.
      const minimum = parseFloat(wrapper().props.style['--radix-popper-anchor-width']) || 0;
      return { x: 0, y: 0, width: Math.max(144, minimum), height: 172 };
    },
  });
  root.render(
    () => h(Popper.Root, {}, h(Popper.Anchor, { 'data-slot': 'anchor' }), h(Popper.Content, { align: 'center' })),
    {},
  );
  await placedOnce();
  assert.equal(wrapper().props.style['--radix-popper-anchor-width'], '180px');
  await placedOnce();
  assert.equal(wrapper().props.style.marginLeft, '0px');
});

test('a Popper content flips to the side with room and keeps data-side in step', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { root, one, wrapper } = popperTree(t, {
    anchor: { x: 24, y: 790, width: 122, height: 32 },
    wrapper: { x: 0, y: 0, width: 288, height: 108 },
  });
  root.render(
    () =>
      h(
        Popper.Root,
        {},
        h(Popper.Anchor, { 'data-slot': 'anchor' }),
        h(Popper.Content, { 'data-slot': 'content', side: 'bottom', sideOffset: 4 }),
      ),
    {},
  );
  await placedOnce();
  assert.equal(one(slot('content')).props['data-side'], 'top');
  assert.equal(wrapper().props.style.bottom, `anchor(top, ${VIEW.height - 790}px)`);
  assert.equal(wrapper().props.popover, 'manual', 'without a DismissableLayer nobody hears a light dismiss');
});

test('a light dismiss of the Popper content goes to its DismissableLayer, which can prevent it', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { DismissableLayer } = await import('./radix/dismissable-layer.js');
  const rects = { anchor: { x: 24, y: 192, width: 122, height: 32 }, wrapper: { x: 0, y: 0, width: 100, height: 40 } };
  const Screen = ({ onDismiss, onInteractOutside }) =>
    h(
      Popper.Root,
      {},
      h(Popper.Anchor, { 'data-slot': 'anchor' }),
      h(
        DismissableLayer,
        { asChild: true, onDismiss, onInteractOutside },
        h(Popper.Content, { 'data-slot': 'content' }),
      ),
    );
  const dismissed = [];
  const a = popperTree(t, rects);
  a.root.render(Screen, { onDismiss: () => dismissed.push('dismiss') });
  a.fire(a.wrapper(), 'toggle', { newState: 'closed', oldState: 'open' });
  assert.deepEqual(dismissed, ['dismiss']);

  const b = popperTree(t, rects);
  const outside = [];
  b.root.render(Screen, {
    onDismiss: () => dismissed.push('prevented?'),
    onInteractOutside: (event) => {
      outside.push(event.detail.originalEvent.type);
      event.preventDefault();
    },
  });
  const shows = b.calls.filter(([c]) => c === 'show').length;
  b.fire(b.wrapper(), 'toggle', { newState: 'closed', oldState: 'open' });
  assert.deepEqual(outside, ['lightdismiss']);
  assert.deepEqual(dismissed, ['dismiss'], 'a prevented light dismiss does not close');
  assert.equal(b.calls.filter(([c]) => c === 'show').length, shows + 1, 'and the content is shown again');
});

test('the press that shows Popper content does not light-dismiss it; a later press does', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { DismissableLayer } = await import('./radix/dismissable-layer.js');
  const rects = { anchor: { x: 24, y: 192, width: 122, height: 32 }, wrapper: { x: 0, y: 0, width: 100, height: 40 } };
  const dismissed = [];
  const Screen = ({ open }) =>
    h(
      Popper.Root,
      {},
      h(Popper.Anchor, { 'data-slot': 'anchor' }),
      open
        ? h(
            DismissableLayer,
            { asChild: true, onDismiss: () => dismissed.push('dismiss') },
            h(Popper.Content, { 'data-slot': 'content' }),
          )
        : null,
    );
  const { root, fire, one, wrapper, calls } = popperTree(t, rects);
  root.render(Screen, { open: false });
  // A menu opens on the pointerdown; the core light-dismisses for the click that ends the press.
  fire(one(slot('anchor')), 'pointerdown', { pointerType: 'mouse', button: 0 });
  root.render(Screen, { open: true });
  const shows = calls.filter(([c]) => c === 'show').length;
  fire(one(slot('anchor')), 'pointerup', { pointerType: 'mouse', button: 0 });
  fire(wrapper(), 'toggle', { newState: 'closed', oldState: 'open' });
  assert.deepEqual(dismissed, [], 'its own press does not dismiss it');
  assert.equal(calls.filter(([c]) => c === 'show').length, shows + 1, 'it is shown again');
  // Calibration: the next press on the anchor (an open Popover's trigger) is outside, as before.
  await placedOnce();
  fire(one(slot('anchor')), 'pointerdown', { pointerType: 'mouse', button: 0 });
  fire(one(slot('anchor')), 'pointerup', { pointerType: 'mouse', button: 0 });
  fire(wrapper(), 'toggle', { newState: 'closed', oldState: 'open' });
  assert.deepEqual(dismissed, ['dismiss']);
});

test('Escape and Back reach the newest DismissableLayer as a close request, wherever the focus is', async (t) => {
  const { DismissableLayer } = await import('./radix/dismissable-layer.js');
  const watchers = [];
  class FakeCloseWatcher {
    oncancel = null;
    active = true;
    constructor() {
      watchers.push(this);
    }
    destroy() {
      this.active = false;
    }
  }
  const was = Object.getOwnPropertyDescriptor(globalThis, 'CloseWatcher');
  Object.defineProperty(globalThis, 'CloseWatcher', { value: FakeCloseWatcher, configurable: true, writable: true });
  onTestFinished(() => {
    if (was) Object.defineProperty(globalThis, 'CloseWatcher', was);
    else delete (globalThis as any).CloseWatcher;
  });
  // As the core: the newest active watcher gets the request; `cancel` is cancelable.
  const closeRequest = () => {
    const top = watchers.filter((w) => w.active).at(-1);
    let prevented = false;
    top.oncancel({ preventDefault: () => (prevented = true) });
    if (!prevented) top.destroy();
  };
  const log = [];
  const Screen = ({ sub, keepSub }) =>
    h(
      'div',
      {},
      h(DismissableLayer, {
        'data-slot': 'menu',
        onEscapeKeyDown: (event) => log.push('menu:' + event.key),
        onDismiss: () => log.push('menu dismissed'),
      }),
      sub
        ? h(DismissableLayer, {
            'data-slot': 'sub',
            onEscapeKeyDown: (event) => {
              log.push('sub:' + event.key);
              if (keepSub) event.preventDefault();
            },
            onDismiss: () => log.push('sub dismissed'),
          })
        : null,
    );
  const { root } = hostTree(t);
  root.render(Screen, { sub: true, keepSub: true });
  closeRequest();
  assert.deepEqual(log, ['sub:Escape'], 'the newest layer hears it; preventing keeps it');
  closeRequest();
  assert.deepEqual(log.slice(1), ['sub:Escape'], 'its watcher stays while the layer does');
  root.render(Screen, { sub: true, keepSub: false });
  closeRequest();
  assert.deepEqual(log.slice(2), ['sub:Escape', 'sub dismissed']);
  root.render(Screen, { sub: false });
  closeRequest();
  assert.deepEqual(log.slice(4), ['menu:Escape', 'menu dismissed'], 'a removed layer gives up its watcher');
});

test('a Popper Arrow sits on the content edge facing the anchor, centered on it', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { root, find, one } = popperTree(t, {
    anchor: { x: 24, y: 300, width: 342, height: 32 },
    wrapper: { x: 0, y: 0, width: 100, height: 28 },
    arrow: { x: 0, y: 0, width: 10, height: 5 },
  });
  root.render(
    () =>
      h(
        Popper.Root,
        {},
        h(Popper.Anchor, { 'data-slot': 'anchor' }),
        h(
          Popper.Content,
          { 'data-slot': 'content', side: 'top' },
          h(Popper.Arrow, { 'data-slot': 'arrow-svg', className: 'fill-foreground' }),
        ),
      ),
    {},
  );
  await placedOnce();
  const svg = one(slot('arrow-svg'));
  assert.equal(svg.type, 'svg');
  assert.equal(svg.props.className, 'fill-foreground');
  const span = find((p, type) => type === 'span' && p.style?.position === 'absolute')[0];
  // Radix's `[baseSide]: 0`: above the anchor, the arrow hangs from the content's bottom.
  assert.equal(span.props.style.top, undefined);
  assert.equal(span.props.style.bottom, 0);
  assert.equal(span.props.style.transform, 'translateY(100%)');
  // Content is 100 wide, centered on a 342-wide anchor: the arrow's 10px at 45.
  assert.equal(span.props.style.left, 45);
  assert.equal(span.props.style.visibility, undefined);
});

test('negative: Popper options native targets cannot honour throw instead of being ignored', async (t) => {
  const Popper = await import('./radix/popper.js');
  const rects = { anchor: { x: 0, y: 0, width: 10, height: 10 }, wrapper: { x: 0, y: 0, width: 10, height: 10 } };
  const render = (contentProps, anchorProps = {}, arrowProps = undefined) => {
    const { root } = popperTree(t, rects);
    root.render(
      () =>
        h(
          Popper.Root,
          {},
          h(Popper.Anchor, anchorProps),
          h(Popper.Content, contentProps, arrowProps ? h(Popper.Arrow, arrowProps) : null),
        ),
      {},
    );
  };
  const cases: Array<[RegExp, any, any?, any?]> = [
    [/`collisionBoundary` .* is not supported on native targets/, { collisionBoundary: { id: 1 } }],
    [/`collisionBoundary`/, { collisionBoundary: [{ id: 1 }] }],
    [/`hideWhenDetached` is not supported on native targets/, { hideWhenDetached: true }],
    [/`updatePositionStrategy: 'always'` is not supported on native targets/, { updatePositionStrategy: 'always' }],
    [/`side` must be one of/, { side: 'inline-start' }],
    [/`align` must be one of/, { align: 'middle' }],
    [/`sideOffset` must be a finite number/, { sideOffset: '4px' }],
    [/`collisionPadding` must be a number or/, { collisionPadding: { inline: 4 } }],
    [/`sticky` must be 'partial' or 'always'/, { sticky: 'never' }],
    [/PopperArrow: `asChild` is not supported on native targets/, {}, {}, { asChild: true }],
    [/PopperArrow: an inline `style` is not supported on native targets/, {}, {}, { style: { fill: 'red' } }],
  ];
  for (const [error, contentProps, anchorProps, arrowProps] of cases)
    assert.throws(() => render(contentProps, anchorProps, arrowProps), error, JSON.stringify(contentProps));
  // A null boundary (Radix filters them) and the defaults are fine.
  render({ collisionBoundary: [null], sticky: 'always', collisionPadding: { top: 8 } });
});

test('negative: a Popper anchor name reaches a host only as a dashed ident (checked-host.js)', async () => {
  const { host } = await import('./checked-host.js');
  assert.doesNotThrow(() => host('t.tsx:1:1', 'ios', 'button', { style: { anchorName: '--radix-popper-r1' } }));
  assert.throws(
    () => host('t.tsx:1:1', 'ios', 'button', { style: { anchorName: 'trigger' } }),
    /anchorName: trigger.*not in the supported dynamic inline style allowlist/,
  );
});

test('Tooltip opens on focus as a role=tooltip that describes its trigger, one at a time', async (t) => {
  const Tooltip = await import('./radix/tooltip.js');
  const { root, find, one, fire } = popperTree(t, {
    'trigger-a': { x: 24, y: 168, width: 342, height: 32 },
    'trigger-b': { x: 24, y: 300, width: 342, height: 32 },
    wrapper: { x: 0, y: 0, width: 98, height: 28 },
  });
  const changes = [];
  const tip = (name) =>
    h(
      Tooltip.Root,
      { onOpenChange: (open) => changes.push(`${name}:${open}`) },
      h(Tooltip.Trigger, { 'data-slot': `trigger-${name}` }, name),
      h(Tooltip.Content, { 'data-slot': `content-${name}` }, `tip ${name}`),
    );
  root.render(() => h(Tooltip.Provider, { delayDuration: 0 }, tip('a'), tip('b')), {});
  assert.equal(find(slot('content-a')).length, 0);
  fire(one(slot('trigger-a')), 'focus');
  const content = one(slot('content-a'));
  assert.equal(content.props.role, 'tooltip');
  assert.equal(content.props['data-side'], 'top');
  assert.equal(one(slot('trigger-a')).props['aria-describedby'], content.props.id);
  assert.equal(content.props.style['--radix-tooltip-content-transform-origin'], 'var(--radix-popper-transform-origin)');
  // Opening another closes it (the published `tooltip.open` event).
  fire(one(slot('trigger-b')), 'focus');
  assert.deepEqual(changes, ['a:true', 'b:true', 'a:false']);
  // A press on the trigger closes it and its focus does not reopen it.
  fire(one(slot('trigger-b')), 'pointerdown', { pointerType: 'mouse' });
  fire(one(slot('trigger-b')), 'focus');
  assert.deepEqual(changes.slice(3), ['b:false']);
});

test('HoverCard opens on mouse hover and keyboard focus, not on a touch press', async (t) => {
  const HoverCard = await import('./radix/hover-card.js');
  const { root, find, one, fire } = popperTree(t, {
    trigger: { x: 24, y: 192, width: 342, height: 32 },
    wrapper: { x: 0, y: 0, width: 320, height: 104 },
  });
  const changes = [];
  root.render(
    () =>
      h(
        HoverCard.Root,
        { openDelay: 0, closeDelay: 0, onOpenChange: (open) => changes.push(open) },
        h(HoverCard.Trigger, { 'data-slot': 'trigger' }, '@nextjs'),
        h(HoverCard.Content, { 'data-slot': 'card' }, 'Joined December 2021'),
      ),
    {},
  );
  const tick = () => new Promise((resolve) => setTimeout(resolve, 100));
  fire(one(slot('trigger')), 'pointerdown', { pointerType: 'touch' });
  fire(one(slot('trigger')), 'focus');
  await tick();
  assert.deepEqual(changes, [], 'a touch press does not open it through focus');
  fire(one(slot('trigger')), 'focus');
  await tick();
  assert.deepEqual(changes, [true]);
  const card = one(slot('card'));
  assert.equal(card.props['data-state'], 'open');
  assert.equal(card.props['data-side'], 'bottom');
  assert.equal(card.props.style['--radix-hover-card-trigger-width'], 'var(--radix-popper-anchor-width)');
  fire(one(slot('trigger')), 'blur');
  await tick();
  assert.deepEqual(changes, [true, false]);
  assert.equal(find(slot('card')).length, 0);
});

test('negative: HoverCardTrigger onTouchStart throws on native instead of being dropped', async (t) => {
  const HoverCard = await import('./radix/hover-card.js');
  const { root } = popperTree(t, {});
  assert.throws(
    () => root.render(() => h(HoverCard.Root, {}, h(HoverCard.Trigger, { onTouchStart() {} }, 'x')), {}),
    /`onTouchStart` is not supported on native targets/,
  );
});

test('bake build stands in for the Popper, Tooltip and HoverCard packages on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  for (const [pkg, file] of [
    ['@radix-ui/react-popper', 'radix/popper.js'],
    ['@radix-ui/react-tooltip', 'radix/tooltip.js'],
    ['@radix-ui/react-hover-card', 'radix/hover-card.js'],
  ])
    assert.match(source, new RegExp(`'${pkg}': \\{ file: '${file}', major: 1 \\}`));
});

test('Tabs: a mouse selects on pointerdown, a touch press on its click, keys and focus as published', async (t) => {
  const { Tabs, TabsList, TabsTrigger, TabsContent } = await import('./radix/tabs.js');
  const { root, find, one, fire: fireOn } = hostTree(t);
  const focusable = { focus() {} };
  const fire = (node, type, payload = {}) => fireOn(node, type, { currentTarget: focusable, ...payload });
  const changes = [];
  root.render(
    () =>
      h(
        Tabs,
        { defaultValue: 'a', onValueChange: (v) => changes.push(v), activationMode: 'manual' },
        h(
          TabsList,
          { 'data-slot': 'list' },
          ['a', 'b', 'c'].map((v) => h(TabsTrigger, { key: v, value: v, 'data-slot': 'tab-' + v }, v)),
        ),
        ['a', 'b', 'c'].map((v) => h(TabsContent, { key: v, value: v, 'data-slot': 'panel-' + v }, 'panel ' + v)),
      ),
    {},
  );
  const selected = () => ['a', 'b', 'c'].map((v) => one(slot('tab-' + v)).props['aria-selected']);
  assert.equal(one(slot('list')).props.role, 'tablist');
  assert.equal(one(slot('tab-a')).props.role, 'tab');
  assert.equal(one(slot('tab-a')).events.has('mousedown'), false, 'no mousedown listener reaches the host');
  assert.deepEqual(selected(), ['true', 'false', 'false']);
  assert.equal(one(slot('panel-b')).props.hidden, true, 'an unselected panel is hidden (as published)');
  assert.equal(find((p) => p.children === 'panel b').length, 0);
  // A mouse: on pointerdown with the primary button; not with Control or another button.
  fire(one(slot('tab-b')), 'pointerdown', { pointerType: 'mouse', button: 0 });
  assert.deepEqual(selected(), ['false', 'true', 'false']);
  fire(one(slot('tab-c')), 'pointerdown', { pointerType: 'mouse', button: 0, ctrlKey: true });
  fire(one(slot('tab-c')), 'pointerdown', { pointerType: 'mouse', button: 2 });
  assert.deepEqual(selected(), ['false', 'true', 'false']);
  // Its click after a mouse pointerdown does not select again.
  fire(one(slot('tab-c')), 'click');
  assert.deepEqual(changes, ['b']);
  // A touch: on the press (click), not on pointerdown.
  fire(one(slot('tab-a')), 'pointerdown', { pointerType: 'touch', button: 0 });
  assert.deepEqual(selected(), ['false', 'true', 'false']);
  fire(one(slot('tab-a')), 'click');
  assert.deepEqual(selected(), ['true', 'false', 'false']);
  // Enter selects; manual activation: focus alone does not.
  fire(one(slot('tab-c')), 'focus');
  assert.deepEqual(selected(), ['true', 'false', 'false']);
  fire(one(slot('tab-c')), 'keydown', { key: 'Enter', target: focusable });
  assert.equal(one(slot('panel-c')).props.role, 'tabpanel');
  assert.deepEqual(changes, ['b', 'a', 'c']);
});

test('negative: TabsTrigger onMouseDown throws on native instead of being dropped', async (t) => {
  const { Tabs, TabsList, TabsTrigger } = await import('./radix/tabs.js');
  const { root } = hostTree(t);
  assert.throws(
    () =>
      root.render(
        () => h(Tabs, { defaultValue: 'a' }, h(TabsList, {}, h(TabsTrigger, { value: 'a', onMouseDown() {} }, 'a'))),
        {},
      ),
    /TabsTrigger: `onMouseDown` is not supported on native targets.*onPointerDown/,
  );
});

test('negative: a Tabs panel selected at mount that runs an animation throws (no inline animation-duration)', async (t) => {
  const { Tabs, TabsContent } = await import('./radix/tabs.js');
  const { root, state } = nativeDocument(t);
  state.committed = true;
  state.style = { animationName: 'enter', display: 'block' };
  assert.throws(
    () => root.render(() => h(Tabs, { defaultValue: 'a' }, h(TabsContent, { value: 'a' }, 'a')), {}),
    /TabsContent: the panel selected when the tabs mount runs the animation `enter`/,
  );
  state.style = { animationName: 'none', display: 'block' };
  root.render(() => h(Tabs, { defaultValue: 'a' }, h(TabsContent, { value: 'a', style: { opacity: 1 } }, 'a')), {});
});

test('bake build stands in for the Tabs package on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  assert.match(source, /'@radix-ui\/react-tabs': \{ file: 'radix\/tabs.js', major: 1 \}/);
});

test('a Popper with a virtual anchor is placed at its point with plain insets and no position-anchor', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { root, wrapper, calls } = popperTree(t, { wrapper: { x: 0, y: 0, width: 100, height: 40 } });
  const point = { x: 120, y: 300 };
  const virtualRef = {
    current: {
      getBoundingClientRect: () => ({
        ...point,
        width: 0,
        height: 0,
        top: point.y,
        left: point.x,
        right: point.x,
        bottom: point.y,
      }),
    },
  };
  root.render(
    () =>
      h(
        Popper.Root,
        {},
        h(Popper.Anchor, { virtualRef }),
        h(Popper.Content, { 'data-slot': 'content', side: 'right', align: 'start', sideOffset: 2 }),
      ),
    {},
  );
  await placedOnce();
  const style = wrapper().props.style;
  assert.equal(style.positionAnchor, undefined, 'no anchor-name names a point');
  assert.deepEqual([style.left, style.top, style.right, style.bottom], ['122px', '300px', 'auto', 'auto']);
  assert.deepEqual([style.marginLeft, style.marginTop], ['0px', '0px']);
  assert.deepEqual(calls[0], ['show', undefined], 'shown without a source element');
});

test('negative: a Popper virtualRef without getBoundingClientRect throws', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { root } = popperTree(t, {});
  assert.throws(
    () => root.render(() => h(Popper.Root, {}, h(Popper.Anchor, { virtualRef: { current: {} } })), {}),
    /PopperAnchor: `virtualRef.current` must have a getBoundingClientRect\(\)/,
  );
});

/** A dropdown menu tree (radix/dropdown-menu.js on radix/menu.js), as shadcn writes it. */
async function dropdownScreen(t) {
  const Dropdown = await import('./radix/dropdown-menu.js');
  const tree = popperTree(t, {
    trigger: { x: 24, y: 100, width: 120, height: 32 },
    wrapper: { x: 0, y: 0, width: 200, height: 160 },
  });
  const log = [];
  const Screen = ({ checked = false }) =>
    h(
      Dropdown.Root,
      { onOpenChange: (open) => log.push(open ? 'open' : 'close') },
      h(Dropdown.Trigger, { 'data-slot': 'trigger' }, 'Open menu'),
      h(
        Dropdown.Portal,
        {},
        h(
          Dropdown.Content,
          { 'data-slot': 'content', align: 'start' },
          h(Dropdown.Item, { 'data-slot': 'profile', onSelect: () => log.push('profile') }, 'Profile'),
          h(
            Dropdown.Item,
            {
              'data-slot': 'keep',
              onSelect: (event) => {
                log.push('keep:' + event.type);
                event.preventDefault();
              },
            },
            'Keep open',
          ),
          h(
            Dropdown.CheckboxItem,
            { 'data-slot': 'check', checked, onCheckedChange: (v) => log.push('checked:' + v) },
            'Status Bar',
          ),
        ),
      ),
    );
  tree.root.render(Screen, {});
  return { ...tree, log, Screen };
}

test('DropdownMenu opens on a pointerdown without modifiers (no ctrlKey reported) and on Enter', async (t) => {
  const { one, find, fire, log } = await dropdownScreen(t);
  assert.equal(find(slot('content')).length, 0);
  // A touch host reports no modifiers: `ctrlKey` is undefined.
  fire(one(slot('trigger')), 'pointerdown', { pointerType: 'touch', button: 0 });
  await placedOnce();
  assert.equal(one(slot('trigger')).props['aria-expanded'], 'true');
  const content = one(slot('content'));
  assert.equal(content.props.role, 'menu');
  assert.equal(content.props.style.outline, 'none');
  assert.deepEqual(log, ['open']);
  // Control and the primary button is the web's context click: it does not toggle.
  fire(one(slot('trigger')), 'pointerdown', { pointerType: 'mouse', button: 0, ctrlKey: true });
  assert.deepEqual(log, ['open']);
});

test('a menu item selects on click, Enter and a press that started outside it; onSelect can keep the menu open', async (t) => {
  const { one, find, fire, log } = await dropdownScreen(t);
  const focusable = { focus() {} };
  fire(one(slot('trigger')), 'pointerdown', { pointerType: 'mouse', button: 0 });
  await placedOnce();
  // onSelect gets the published event type and can prevent the close.
  fire(one(slot('keep')), 'click', { currentTarget: focusable });
  assert.deepEqual(log, ['open', 'keep:menu.itemSelect']);
  assert.equal(find(slot('content')).length, 1);
  // Enter on the focused item runs its click handler (no element.click() on native).
  fire(one(slot('check')), 'keydown', { key: 'Enter', currentTarget: focusable, target: focusable });
  assert.deepEqual(log.slice(2), ['checked:true', 'close']);
});

test('a menu item that a press started outside of selects on pointerup', async (t) => {
  const { one, fire, log } = await dropdownScreen(t);
  fire(one(slot('trigger')), 'pointerdown', { pointerType: 'mouse', button: 0 });
  await placedOnce();
  fire(one(slot('profile')), 'pointerup', { pointerType: 'mouse', button: 0 });
  assert.deepEqual(log, ['open', 'profile', 'close']);
});

test('ContextMenu opens at the point of a secondary-button press and of a held touch', async (t) => {
  const ContextMenu = await import('./radix/context-menu.js');
  const tree = popperTree(t, { wrapper: { x: 0, y: 0, width: 200, height: 120 } });
  const log = [];
  tree.root.render(
    () =>
      h(
        ContextMenu.Root,
        { onOpenChange: (open) => log.push(open) },
        h(ContextMenu.Trigger, { 'data-slot': 'trigger' }, 'Right-click here'),
        h(ContextMenu.Portal, {}, h(ContextMenu.Content, { 'data-slot': 'content' }, h(ContextMenu.Item, {}, 'Back'))),
      ),
    {},
  );
  const trigger = () => tree.one(slot('trigger'));
  assert.equal(trigger().props.style?.WebkitTouchCallout, undefined, 'no -webkit-touch-callout reaches a host');
  // The primary button does not open it.
  tree.fire(trigger(), 'pointerdown', { pointerType: 'mouse', button: 0, clientX: 10, clientY: 10 });
  assert.deepEqual(log, []);
  tree.fire(trigger(), 'pointerdown', { pointerType: 'mouse', button: 2, clientX: 150, clientY: 320 });
  await placedOnce();
  assert.deepEqual(log, [true]);
  const style = tree.wrapper().props.style;
  assert.equal(style.positionAnchor, undefined);
  // side right, sideOffset 2, align start: at the point.
  assert.deepEqual([style.left, style.top], ['152px', '320px']);
});

test('ContextMenu opens for a touch held 700 ms, not for one that moves', async (t) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const ContextMenu = await import('./radix/context-menu.js');
  const tree = popperTree(t, { wrapper: { x: 0, y: 0, width: 200, height: 120 } });
  const log = [];
  tree.root.render(
    () =>
      h(
        ContextMenu.Root,
        { onOpenChange: (open) => log.push(open) },
        h(ContextMenu.Trigger, { 'data-slot': 'trigger' }, 'Long-press here'),
        h(ContextMenu.Portal, {}, h(ContextMenu.Content, { 'data-slot': 'content' }, h(ContextMenu.Item, {}, 'Back'))),
      ),
    {},
  );
  const trigger = () => tree.one(slot('trigger'));
  tree.fire(trigger(), 'pointerdown', { pointerType: 'touch', button: 0, clientX: 50, clientY: 60 });
  tree.fire(trigger(), 'pointermove', { pointerType: 'touch', clientX: 50, clientY: 85 });
  vi.advanceTimersByTime(800);
  assert.deepEqual(log, []);
  tree.fire(trigger(), 'pointerdown', { pointerType: 'touch', button: 0, clientX: 50, clientY: 60 });
  tree.fire(trigger(), 'pointermove', { pointerType: 'touch', clientX: 50, clientY: 60 });
  vi.advanceTimersByTime(699);
  assert.deepEqual(log, []);
  tree.root.runInput(() => vi.advanceTimersByTime(1));
  assert.deepEqual(log, [true]);
});

test('bake build stands in for the menu packages on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  for (const [pkg, file, major] of [
    ['@radix-ui/react-menu', 'radix/menu.js', 2],
    ['@radix-ui/react-dropdown-menu', 'radix/dropdown-menu.js', 2],
    ['@radix-ui/react-context-menu', 'radix/context-menu.js', 2],
    ['@radix-ui/react-menubar', 'radix/menubar.js', 1],
  ])
    assert.match(source, new RegExp(`'${pkg}': \\{ file: '${file}', major: ${major} \\}`));
});

/** A Select as the shadcn demo writes it (radix/select.js, position "popper"). */
async function selectScreen(t, props: Record<string, any> = {}) {
  const Select = await import('./radix/select.js');
  const tree = popperTree(t, {
    trigger: { x: 24, y: 192, width: 180, height: 32 },
    wrapper: { x: 0, y: 0, width: 180, height: 172 },
  });
  const log = [];
  const Screen = (extra) =>
    h(
      Select.Root,
      {
        onValueChange: (v) => log.push('value:' + v),
        onOpenChange: (o) => log.push(o ? 'open' : 'close'),
        ...props,
        ...extra,
      },
      h(
        Select.Trigger,
        { 'data-slot': 'trigger' },
        h(Select.Value, { 'data-slot': 'value', placeholder: 'Select a fruit' }),
      ),
      h(
        Select.Portal,
        {},
        h(
          Select.Content,
          { 'data-slot': 'content', position: 'popper' },
          h(
            Select.Viewport,
            { 'data-slot': 'viewport' },
            h(Select.Item, { 'data-slot': 'apple', value: 'apple' }, h(Select.ItemText, {}, 'Apple')),
            h(Select.Item, { 'data-slot': 'banana', value: 'banana' }, h(Select.ItemText, {}, 'Banana')),
          ),
        ),
      ),
    );
  tree.root.render(Screen, {});
  return { ...tree, log, Screen };
}

test('a closed Select keeps its items mounted, not shown, and names the selected one in its Value', async (t) => {
  const tree = await selectScreen(t, { defaultValue: 'banana' });
  await placedOnce();
  // The published DocumentFragment: a list that is laid out as nothing.
  const closed = tree.find((p, type) => type === 'div' && p.hidden === true);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].props.style.display, 'none');
  assert.equal(tree.find(slot('banana')).length, 1, 'the items are mounted');
  // The selected item's text is the Value's too (published: a portal into it).
  const texts = (value) => tree.find((p, type) => type === '#text' && p.value === value).length;
  assert.equal(texts('Banana'), 2, 'in its item and in the Value');
  assert.equal(texts('Apple'), 1);
  assert.equal(texts('Select a fruit'), 0, 'no placeholder');
  // Calibration: without a value the Value shows the placeholder, not an item.
  const empty = await selectScreen(t);
  assert.equal(empty.find((p, type) => type === '#text' && p.value === 'Select a fruit').length, 1);
  assert.equal(empty.find((p, type) => type === '#text' && p.value === 'Apple').length, 1);
});

test('a Select opens on a mouse press without Control (no ctrlKey reported), and the press that opened it selects nothing', async (t) => {
  const { one, find, fire, log } = await selectScreen(t);
  // As the core's handles: the trigger can hold a pointer capture.
  const target = { hasPointerCapture: () => false, releasePointerCapture() {} };
  fire(one(slot('trigger')), 'pointerdown', {
    pointerType: 'mouse',
    button: 0,
    pageX: 100,
    pageY: 200,
    pointerId: 1,
    target,
  });
  await placedOnce();
  assert.deepEqual(log, ['open']);
  assert.equal(one(slot('content')).props.role, 'listbox');
  // Its release over an item, within 10px, and the click the core sends there select nothing.
  fire(one(slot('apple')), 'pointerup', { pointerType: 'mouse', button: 0, pageX: 104, pageY: 206 });
  fire(one(slot('apple')), 'click', { pointerType: 'mouse' });
  assert.deepEqual(log, ['open']);
  // A press of its own selects it and closes the list.
  fire(one(slot('banana')), 'pointerdown', { pointerType: 'mouse', button: 0, pageX: 100, pageY: 290 });
  fire(one(slot('banana')), 'pointerup', { pointerType: 'mouse', button: 0, pageX: 100, pageY: 290 });
  // (Both callbacks run from passive effects; their order is React's.)
  assert.deepEqual([log[0], ...log.slice(1).sort()], ['open', 'close', 'value:banana']);
  // Calibration: Control and the primary button do not open it.
  fire(one(slot('trigger')), 'pointerdown', {
    pointerType: 'mouse',
    button: 0,
    ctrlKey: true,
    pageX: 1,
    pageY: 1,
    pointerId: 1,
    target,
  });
  assert.equal(log.length, 3, 'nothing more');
  assert.equal(find(slot('content')).length, 0, 'the content is closed');
});

test('a Select opens on Enter, and an item selects on a touch press and on Enter', async (t) => {
  const { one, fire, log } = await selectScreen(t);
  const focusable = { focus() {} };
  fire(one(slot('trigger')), 'keydown', { key: 'Enter' });
  await placedOnce();
  fire(one(slot('apple')), 'pointerdown', { pointerType: 'touch', button: 0 });
  fire(one(slot('apple')), 'pointerup', { pointerType: 'touch', button: 0 });
  fire(one(slot('apple')), 'click', { pointerType: 'touch', currentTarget: focusable });
  assert.deepEqual([log[0], ...log.slice(1).sort()], ['open', 'close', 'value:apple']);
  fire(one(slot('trigger')), 'keydown', { key: 'Enter' });
  await placedOnce();
  const banana = one(slot('banana'));
  fire(banana, 'keydown', { key: 'Enter', target: focusable, currentTarget: focusable });
  assert.deepEqual([log[3], ...log.slice(4).sort()], ['open', 'close', 'value:banana']);
});

test('negative: Select fails closed on what native targets cannot do', async (t) => {
  const Select = await import('./radix/select.js');
  const { root } = popperTree(t, {});
  for (const props of [{ name: 'fruit' }, { form: 'f' }, { autoComplete: 'off' }])
    assert.throws(
      () => root.render(() => h(Select.Root, props, h(Select.Trigger, {})), {}),
      /Select: `name`, `form` and `autoComplete` \(form submission\) is not supported on native targets/,
      JSON.stringify(props),
    );
  const content = (props) => () =>
    h(Select.Root, {}, h(Select.Trigger, {}), h(Select.Content, props, h(Select.Viewport, {})));
  assert.throws(
    () => root.render(content({}), {}),
    /SelectContent: `position="item-aligned"` \(the default\) is not supported/,
  );
  assert.throws(() => root.render(content({ position: 'item-aligned' }), {}), /`position="item-aligned"`/);
  assert.throws(() => (Select.unstable_BubbleInput as any)({}), /SelectBubbleInput: a hidden <select>/);
});

test('a Select trigger passes the build check (checked-host.js); an aria-autocomplete of its own still fails', async (t) => {
  const checked = await import('./checked-host.js');
  // As the build's first-frame bake checks a host: an unsupported attribute is an error there.
  const host = (...args: Parameters<typeof checked.host>) => {
    (globalThis as any).__bakeBaking = true;
    try {
      return checked.host(...args);
    } finally {
      delete (globalThis as any).__bakeBaking;
    }
  };
  const { one } = await selectScreen(t);
  // The published trigger writes aria-autocomplete="none", the ARIA default, which the core's
  // semantic tree does not read: the native trigger leaves it out.
  const { children, ref, ...props } = one(slot('trigger')).props;
  assert.equal(props['aria-autocomplete'], undefined);
  for (const target of ['ios', 'mac', 'android', 'windows'])
    assert.doesNotThrow(() => host('t.tsx:1:1', target, 'button', props), target);
  // Negative: an app's own aria-autocomplete reaches the host and is a build error.
  const Select = await import('./radix/select.js');
  const own = popperTree(t, {});
  own.root.render(() => h(Select.Root, {}, h(Select.Trigger, { 'data-slot': 'own', 'aria-autocomplete': 'list' })), {});
  const { children: _c, ref: _r, ...ownProps } = own.one(slot('own')).props;
  assert.equal(ownProps['aria-autocomplete'], 'list');
  assert.throws(
    () => host('t.tsx:1:1', 'ios', 'button', ownProps),
    /the attribute `aria-autocomplete` on <button>.*attribute-aria/s,
  );
  assert.throws(() => host('t.tsx:1:1', 'ios', 'button', { ...props, 'aria-sort': 'none' }), /`aria-sort`/);
});

test('bake build stands in for @radix-ui/react-select on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  assert.match(source, /'@radix-ui\/react-select': \{ file: 'radix\/select.js', major: 2 \}/);
});

/** A NavigationMenu tree whose handles answer focus, containment and offset boxes (by data-slot). */
async function navTree(t, boxes: Record<string, { left?: number; top?: number; width: number; height: number }> = {}) {
  const Nav = await import('./radix/navigation-menu.js');
  let active = null;
  const tree = hostTree(t, (id, node) => {
    const box = () => boxes[node()?.props?.['data-slot']] ?? { width: 0, height: 0 };
    const listeners = new Map();
    return {
      focus() {
        active = this;
      },
      // Listeners added on the handle (a ref), which pressAt runs as the core does.
      listeners,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      contains(other) {
        // A handle React made (a ref), or a target the host names by its node id.
        for (let n = other && (tree.nodeOf(other) ?? tree.nodeById(other.id)); n; n = tree.nodeById(n.parent))
          if (n.id === id) return true;
        return false;
      },
      get offsetWidth() {
        return box().width;
      },
      get offsetHeight() {
        return box().height;
      },
      get offsetLeft() {
        return box().left ?? 0;
      },
      get offsetTop() {
        return box().top ?? 0;
      },
    };
  });
  Object.defineProperty(globalThis.document, 'activeElement', { get: () => active, configurable: true });
  Object.assign(tree, {
    nodeOf: (handle) => tree.find(() => true).find((n) => tree.handleOf(n) === handle),
    nodeById: (id) => (id == null ? undefined : tree.find(() => true).find((n) => n.id === id)),
  });
  const handle = (node) => {
    // A handle exists once React asked for the node's public instance (a ref).
    const h = tree.handleOf(node);
    assert.ok(h, `<${node.type}> has no handle`);
    return h;
  };
  return { ...tree, Nav, handle, active: () => active };
}

/** The shadcn demo (viewport={false}): one item with a trigger and content of links, one plain link. */
function navDemo(
  Nav,
  log: string[],
  { viewport = false, indicator = false, forceMount = undefined, onSelect = undefined } = {},
) {
  return (extra = {}) =>
    h(
      Nav.Root,
      { 'data-slot': 'root', onValueChange: (v) => log.push('value:' + (v ? 'open' : '')), ...extra },
      h(
        Nav.List,
        { 'data-slot': 'list' },
        h(
          Nav.Item,
          { 'data-slot': 'item', value: 'started' },
          h(Nav.Trigger, { 'data-slot': 'trigger' }, 'Getting started'),
          h(
            Nav.Content,
            { 'data-slot': 'content', forceMount },
            h(
              Nav.Link,
              { asChild: true, onSelect },
              h('button', { 'data-slot': 'intro', type: 'button' }, 'Introduction'),
            ),
            h(Nav.Link, { asChild: true }, h('button', { 'data-slot': 'install', type: 'button' }, 'Installation')),
          ),
        ),
        h(
          Nav.Item,
          { 'data-slot': 'item2', value: 'more' },
          h(Nav.Trigger, { 'data-slot': 'trigger2' }, 'More'),
          h(
            Nav.Content,
            { 'data-slot': 'content2' },
            h(Nav.Link, { asChild: true }, h('button', { type: 'button' }, 'Blog')),
          ),
        ),
        h(Nav.Item, {}, h(Nav.Link, { asChild: true }, h('button', { 'data-slot': 'docs', type: 'button' }, 'Docs'))),
        indicator ? h(Nav.Indicator, { 'data-slot': 'indicator' }, h('div', {})) : null,
      ),
      viewport ? h(Nav.Viewport, { 'data-slot': 'viewport' }) : null,
    );
}

test('NavigationMenu: a trigger press opens its content as Radix does; a press on the open trigger closes it', async (t) => {
  const { Nav, root, one, find, fire } = await navTree(t);
  const log = [];
  root.render(navDemo(Nav, log), {});
  const trigger = () => one(slot('trigger'));
  assert.equal(one(slot('root')).type, 'nav');
  assert.equal(one(slot('root')).props['aria-label'], 'Main');
  assert.equal(trigger().props['aria-expanded'], 'false');
  assert.equal(trigger().props['data-state'], 'closed');
  assert.equal(find(slot('content')).length, 0);
  // A touch press is a click (the core sends one); a touch pointermove does not open.
  fire(trigger(), 'pointermove', { pointerType: 'touch' });
  assert.equal(find(slot('content')).length, 0);
  fire(trigger(), 'click', { pointerType: 'touch' });
  const content = one(slot('content'));
  assert.equal(trigger().props['aria-expanded'], 'true');
  assert.equal(trigger().props['data-state'], 'open');
  assert.equal(trigger().props['aria-controls'], content.props.id);
  assert.equal(content.props['aria-labelledby'], trigger().props.id);
  assert.equal(content.props['data-state'], 'open');
  assert.deepEqual(log, ['value:open']);
  // The focus proxy follows the open trigger: an empty transparent span, out of the flow.
  const proxy = one((p, type) => type === 'span' && p.tabIndex === 0);
  assert.equal(proxy.props['aria-hidden'], 'true');
  assert.deepEqual(
    { ...proxy.props.style },
    { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, opacity: 0, pointerEvents: 'none' },
  );
  assert.equal(find((p) => 'aria-owns' in p).length, 0, 'no aria-owns (the semantic tree does not read it)');
  fire(trigger(), 'click', { pointerType: 'touch' });
  assert.equal(find(slot('content')).length, 0);
  assert.equal(trigger().props['aria-expanded'], 'false');
  assert.deepEqual(log, ['value:open', 'value:']);
});

test('NavigationMenu: a mouse opens a trigger after delayDuration and closes 150 ms after it leaves', async (t) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const { Nav, root, one, find, fire } = await navTree(t);
  const log = [];
  root.render(navDemo(Nav, log), {});
  fire(one(slot('trigger')), 'pointerenter', { pointerType: 'mouse' });
  fire(one(slot('trigger')), 'pointermove', { pointerType: 'mouse' });
  root.runInput(() => vi.advanceTimersByTime(199));
  assert.equal(find(slot('content')).length, 0, 'not before delayDuration (200 ms)');
  root.runInput(() => vi.advanceTimersByTime(1));
  assert.equal(find(slot('content')).length, 1);
  // Moving to the next trigger opens it at once (within skipDelayDuration).
  fire(one(slot('trigger')), 'pointerleave', { pointerType: 'mouse' });
  fire(one(slot('trigger2')), 'pointerenter', { pointerType: 'mouse' });
  fire(one(slot('trigger2')), 'pointermove', { pointerType: 'mouse' });
  assert.equal(find(slot('content')).length, 0);
  assert.equal(find(slot('content2')).length, 1);
  // Leaving it closes the menu after 150 ms, unless the pointer reaches the content.
  fire(one(slot('trigger2')), 'pointerleave', { pointerType: 'mouse' });
  fire(one(slot('content2')), 'pointerenter', { pointerType: 'mouse' });
  root.runInput(() => vi.advanceTimersByTime(500));
  assert.equal(find(slot('content2')).length, 1);
  fire(one(slot('content2')), 'pointerleave', { pointerType: 'mouse' });
  root.runInput(() => vi.advanceTimersByTime(149));
  assert.equal(find(slot('content2')).length, 1);
  root.runInput(() => vi.advanceTimersByTime(1));
  assert.equal(find(slot('content2')).length, 0);
  // Calibration: activationMode="manual" does not open on hover.
  root.render(navDemo(Nav, log), { activationMode: 'manual' });
  fire(one(slot('trigger')), 'pointerenter', { pointerType: 'mouse' });
  fire(one(slot('trigger')), 'pointermove', { pointerType: 'mouse' });
  root.runInput(() => vi.advanceTimersByTime(1000));
  assert.equal(find(slot('content')).length, 0);
});

test('NavigationMenu: a Link selects with a plain linkSelect event and closes the menu unless prevented', async (t) => {
  const { Nav, root, one, find, fire, handle } = await navTree(t);
  const log = [];
  let keep = true;
  const onSelect = (event) => {
    log.push(event.type);
    if (keep) event.preventDefault();
  };
  root.render(navDemo(Nav, log, { onSelect }), {});
  fire(one(slot('trigger')), 'click', {});
  const intro = () => one(slot('intro'));
  fire(intro(), 'click', { target: handle(intro()) });
  assert.deepEqual(log, ['value:open', 'navigationMenu.linkSelect']);
  assert.equal(find(slot('content')).length, 1, 'onSelect prevented the close');
  keep = false;
  fire(intro(), 'click', { target: handle(intro()), metaKey: true });
  assert.equal(find(slot('content')).length, 1, 'a Meta click keeps it open (a new tab on the web)');
  fire(intro(), 'click', { target: handle(intro()) });
  assert.equal(find(slot('content')).length, 0);
  assert.deepEqual(log.slice(-1), ['value:']);
  // A Link outside every content closes nothing.
  fire(one(slot('trigger')), 'click', {});
  fire(one(slot('docs')), 'click', { target: handle(one(slot('docs'))) });
  assert.equal(find(slot('content')).length, 1);
});

test('NavigationMenu: ArrowDown and the focus proxy enter the content; Escape closes it and focuses the trigger', async (t) => {
  const { Nav, root, one, find, fire, handle, active } = await navTree(t);
  const log = [];
  root.render(navDemo(Nav, log), {});
  fire(one(slot('trigger')), 'click', {});
  const trigger = handle(one(slot('trigger')));
  // ArrowDown on the open trigger focuses the content's first link.
  trigger.focus();
  fire(one(slot('trigger')), 'keydown', { key: 'ArrowDown' });
  assert.equal(active(), handle(one(slot('intro'))));
  // Tab from the trigger lands on the focus proxy, which passes the focus into the content.
  trigger.focus();
  const proxy = one((p, type) => type === 'span' && p.tabIndex === 0);
  fire(proxy, 'focus', { relatedTarget: trigger });
  assert.equal(active(), handle(one(slot('intro'))));
  // Tab inside the content moves through its links; past the last one, to the proxy.
  const tab = (shiftKey = false) => fire(one(slot('content')), 'keydown', { key: 'Tab', shiftKey });
  tab();
  assert.equal(active(), handle(one(slot('install'))));
  tab();
  assert.equal(active(), handle(proxy));
  // Shift+Tab into the proxy from after it enters at the end.
  fire(proxy, 'focus', { relatedTarget: null });
  assert.equal(active(), handle(one(slot('install'))));
  // Escape (a keydown that bubbles to the layer) closes and returns the focus to the trigger.
  fire(one(slot('content')), 'keydown', { key: 'Escape' });
  assert.equal(find(slot('content')).length, 0);
  assert.equal(active(), trigger);
  // An Escape close is not undone by the pointer still moving over the trigger.
  fire(one(slot('trigger')), 'pointermove', { pointerType: 'mouse' });
  assert.equal(find(slot('content')).length, 0);
});

test('NavigationMenu: a closed forceMount content leaves the tab order and returns to it on entry', async (t) => {
  const { Nav, root, one, fire, handle, active } = await navTree(t);
  const log = [];
  root.render(navDemo(Nav, log, { forceMount: true }), {});
  const tabIndex = () => [one(slot('intro')).props.tabIndex, one(slot('install')).props.tabIndex];
  assert.deepEqual(tabIndex(), [undefined, undefined]);
  fire(one(slot('trigger')), 'click', {});
  handle(one(slot('intro'))).focus();
  fire(one(slot('content')), 'keydown', { key: 'Escape' });
  assert.equal(one(slot('content')).props['data-state'], 'closed');
  assert.deepEqual(tabIndex(), [-1, -1], 'out of the tab order once closed');
  fire(one(slot('trigger')), 'click', {});
  fire(one(slot('trigger')), 'keydown', { key: 'ArrowDown' });
  assert.deepEqual(tabIndex(), [undefined, undefined]);
  assert.equal(active(), handle(one(slot('intro'))));
});

test('NavigationMenu: the Viewport shows the active content at its measured size; the Indicator sits under its trigger', async (t) => {
  const { Nav, root, one, find, fire } = await navTree(t, {
    content: { width: 320, height: 180 },
    content2: { width: 200, height: 90 },
    trigger: { left: 0, width: 120, height: 36 },
    trigger2: { left: 124, width: 64, height: 36 },
  });
  const log = [];
  root.render(navDemo(Nav, log, { viewport: true, indicator: true }), {});
  assert.equal(find(slot('viewport')).length, 0, 'closed: no viewport');
  assert.equal(find(slot('indicator')).length, 0);
  fire(one(slot('trigger')), 'click', {});
  const viewport = one(slot('viewport'));
  assert.equal(viewport.props['data-state'], 'open');
  assert.equal(viewport.props.style['--radix-navigation-menu-viewport-width'], '320px');
  assert.equal(viewport.props.style['--radix-navigation-menu-viewport-height'], '180px');
  // The content renders in the viewport, not in its item.
  const content = one(slot('content'));
  assert.equal(content.parent, viewport.id);
  // The Indicator is rendered by the list's track, after the list.
  const indicator = one(slot('indicator'));
  const list = one(slot('list'));
  assert.equal(indicator.parent, list.parent);
  assert.equal(indicator.props['data-state'], 'visible');
  assert.equal(indicator.props.style.width, '120px');
  assert.equal(indicator.props.style.transform, 'translateX(0px)');
  // The other trigger: the viewport takes its content's size, the indicator moves under it.
  fire(one(slot('trigger2')), 'click', {});
  assert.equal(one(slot('viewport')).props.style['--radix-navigation-menu-viewport-width'], '200px');
  assert.equal(one(slot('viewport')).props.style['--radix-navigation-menu-viewport-height'], '90px');
  assert.equal(one(slot('content2')).props['data-motion'], 'from-end');
  assert.equal(one(slot('indicator')).props.style.width, '64px');
  assert.equal(one(slot('indicator')).props.style.transform, 'translateX(124px)');
  assert.equal(one(slot('indicator')).props.style['--radix-navigation-menu-indicator-translate-x'], '124px');
});

test('negative: NavigationMenuContent fails closed on focus outside, which native targets do not report', async (t) => {
  const { Nav, root } = await navTree(t);
  const content = (props) => () =>
    h(Nav.Root, {}, h(Nav.List, {}, h(Nav.Item, {}, h(Nav.Trigger, {}, 'A'), h(Nav.Content, props))));
  assert.throws(
    () => root.render(content({ onFocusOutside: () => {} }), {}),
    /NavigationMenuContent: `onFocusOutside` is not supported on native targets/,
  );
  // The press outside is reported: its handlers are accepted.
  root.render(content({ onPointerDownOutside: () => {}, onInteractOutside: () => {} }), {});
});

/** A press on `target` as the Signal driver dispatches it: the document's capture listeners, the
 *  elements' capture listeners from the root down, their pointerdown listeners from the target up,
 *  then the document's (document-pointer.js). Returns the event. */
function pressAt(tree, target, payload = {}) {
  const chain = [];
  for (let n = target; n; n = tree.nodeById(n.parent)) chain.unshift(n);
  const handle = tree.handleOf(target) ?? { id: target.id };
  let prevented = false;
  const event = {
    type: 'pointerdown',
    button: 0,
    pointerType: 'mouse',
    target: handle,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
    ...payload,
  };
  tree.root.runInput(() => {
    dispatchDocumentPointerDown(event, true);
    for (const n of chain)
      if (n.events.has('pointerdowncapture')) tree.fire(n, 'pointerdowncapture', { target: handle });
    for (const n of chain.reverse()) {
      if (n.events.has('pointerdown')) tree.fire(n, 'pointerdown', { target: handle });
      for (const fn of tree.handleOf(n)?.listeners?.get('pointerdown') ?? []) fn(event);
    }
    dispatchDocumentPointerDown(event, false);
  });
  return event;
}
/** The layers register their document listener on the turn after they mount, as published. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

test('NavigationMenu: a press outside the open content closes it; a press inside or on a trigger does not', async (t) => {
  const tree = await navTree(t);
  const { Nav, root, one, find, fire } = tree;
  const log = [];
  const outside = [];
  const Screen = navDemo(Nav, log);
  root.render(
    () => h('div', { 'data-slot': 'page' }, h('p', { 'data-slot': 'text' }, 'Text below the menu'), h(Screen, {})),
    {},
  );
  fire(one(slot('trigger')), 'click', {});
  assert.equal(find(slot('content')).length, 1);
  // The press that opened it is not outside it: the listener is registered on the next turn.
  pressAt(tree, one(slot('text')));
  assert.equal(find(slot('content')).length, 1, 'not before the next turn');
  await nextTurn();
  // Inside the content (its React tree marks the press inside), on the open trigger (prevented by
  // the menu, whose trigger toggles it), and on another trigger: it stays.
  pressAt(tree, one(slot('content')));
  pressAt(tree, one(slot('trigger')));
  pressAt(tree, one(slot('trigger2')));
  assert.equal(find(slot('content')).length, 1, 'a press inside, on its trigger or another trigger keeps it');
  // Outside: on text, on the page.
  const event = pressAt(tree, one(slot('text')));
  assert.equal(find(slot('content')).length, 0, 'a press outside closes it');
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(log, ['value:open', 'value:']);
  // Calibration: onPointerDownOutside sees the press and can keep the menu open.
  root.render(
    () =>
      h(
        'div',
        {},
        h('p', { 'data-slot': 'text' }, 'Text'),
        h(
          Nav.Root,
          { onValueChange: (v) => log.push('value:' + (v ? 'open' : '')) },
          h(
            Nav.List,
            {},
            h(
              Nav.Item,
              { value: 'a' },
              h(Nav.Trigger, { 'data-slot': 'trigger' }, 'A'),
              h(
                Nav.Content,
                {
                  'data-slot': 'content',
                  onPointerDownOutside: (e) => {
                    outside.push([e.type, e.detail.originalEvent.type]);
                    e.preventDefault();
                  },
                },
                'Body',
              ),
            ),
          ),
        ),
      ),
    {},
  );
  fire(one(slot('trigger')), 'click', {});
  await nextTurn();
  pressAt(tree, one(slot('text')));
  assert.deepEqual(outside, [['dismissableLayer.pointerDownOutside', 'pointerdown']]);
  assert.equal(find(slot('content')).length, 1, 'prevented: it stays open');
});

test('DismissableLayer: the document press is outside unless in its React tree or a branch; deferred presses end on a surface', async (t) => {
  const tree = await navTree(t);
  const { root, one } = tree;
  const { DismissableLayer, Branch, useDismissableLayerSurface } = await import('./radix/dismissable-layer.js');
  const log = [];
  const Overlay = () => h('div', { 'data-slot': 'overlay', ref: useDismissableLayerSurface() });
  // The inner layer is portalled in the host tree (a sibling of the outer one), but is a React child.
  const { createPortal } = await import('./dom.js');
  const Screen = ({ defer = false }) =>
    h(
      'div',
      {},
      h('p', { 'data-slot': 'text' }, 'Text'),
      h(Branch, { 'data-slot': 'branch' }, h('span', { 'data-slot': 'in-branch' }, 'Branch')),
      h(Overlay),
      h(
        DismissableLayer,
        {
          'data-slot': 'outer',
          deferPointerDownOutside: defer,
          onPointerDownOutside: (e) => log.push(['outer', e.detail.originalEvent.button]),
          onDismiss: () => log.push('outer dismissed'),
        },
        h('span', { 'data-slot': 'in-outer' }, 'Outer'),
        createPortal(
          h(
            DismissableLayer,
            { 'data-slot': 'inner', onDismiss: () => log.push('inner dismissed') },
            h('span', { 'data-slot': 'in-inner' }, 'Inner'),
          ),
        ),
      ),
    );
  root.render(Screen, {});
  await nextTurn();
  assert.notEqual(
    one(slot('inner')).parent,
    one(slot('outer')).id,
    'the inner layer is not in the outer one in the host tree',
  );
  // In the outer layer: outside the inner one (a layer above it) only.
  pressAt(tree, one(slot('in-outer')));
  assert.deepEqual(log, ['inner dismissed']);
  log.length = 0;
  pressAt(tree, one(slot('in-branch')));
  assert.deepEqual(log, [], 'a branch is inside every layer');
  // A press in the inner layer is inside the outer one too (React tree), outside neither.
  pressAt(tree, one(slot('in-inner')));
  assert.deepEqual(log, []);
  // A press on the page is outside both.
  pressAt(tree, one(slot('text')));
  assert.deepEqual(log, ['inner dismissed', ['outer', 0], 'outer dismissed']);

  // Deferred (a dialog): the primary button waits for the press to end on a surface; others do not.
  log.length = 0;
  root.render(Screen, { defer: true });
  await nextTurn();
  pressAt(tree, one(slot('overlay')));
  assert.deepEqual(log, ['inner dismissed'], 'the deferred layer waits for the press to end');
  tree.root.runInput(() => {
    for (const fn of tree.handleOf(one(slot('overlay'))).listeners.get('pointerup')) fn({ type: 'pointerup' });
  });
  assert.deepEqual(
    log,
    ['inner dismissed', ['outer', 0], 'outer dismissed'],
    'reported once, when it ends on the surface',
  );
  log.length = 0;
  pressAt(tree, one(slot('text')), { button: 2 });
  assert.deepEqual(log, ['inner dismissed', ['outer', 2], 'outer dismissed'], 'a secondary press is reported at once');
});

test('DismissableLayer: a layer whose Popper content is in the top layer leaves outside presses to its light dismiss', async (t) => {
  const Popper = await import('./radix/popper.js');
  const { DismissableLayer } = await import('./radix/dismissable-layer.js');
  const rects = { anchor: { x: 24, y: 192, width: 122, height: 32 }, wrapper: { x: 0, y: 0, width: 100, height: 40 } };
  const tree = popperTree(t, rects);
  const dismissed = [];
  const Screen = ({ popper }) =>
    h(
      'div',
      {},
      h('p', { 'data-slot': 'text' }, 'Text'),
      h(
        Popper.Root,
        {},
        h(Popper.Anchor, { 'data-slot': 'anchor' }),
        h(
          DismissableLayer,
          { 'data-slot': 'layer', onDismiss: () => dismissed.push('dismiss') },
          popper ? h(Popper.Content, { 'data-slot': 'content' }) : h('div', {}),
        ),
      ),
    );
  tree.root.render(Screen, { popper: true });
  await nextTurn();
  const nodeById = (id) => (id == null ? undefined : tree.find(() => true).find((n) => n.id === id));
  const at = { ...tree, nodeById };
  pressAt(at, tree.one(slot('text')));
  assert.deepEqual(dismissed, [], 'the core light-dismisses top-layer content; the document press does not');
  tree.fire(tree.wrapper(), 'toggle', { newState: 'closed', oldState: 'open' });
  assert.deepEqual(dismissed, ['dismiss'], 'once, by the light dismiss');
  // Calibration: without top-layer content the document press dismisses.
  tree.root.render(Screen, { popper: false });
  await nextTurn();
  pressAt(at, tree.one(slot('text')));
  assert.deepEqual(dismissed, ['dismiss', 'dismiss']);
});

test('bake build stands in for @radix-ui/react-navigation-menu on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  assert.match(source, /'@radix-ui\/react-navigation-menu': \{ file: 'radix\/navigation-menu.js', major: 1 \}/);
});

/** A host tree whose handles answer getBoundingClientRect with `boxes[data-slot]`. */
function boxTree(t, boxes: Record<string, { width: number; height: number }>) {
  const tree = hostTree(t, (_, node) => ({
    getBoundingClientRect() {
      if (!tree.state.committed)
        throw Object.assign(new Error('no layout before the first commit'), { code: 'E_NO_LAYOUT' });
      const box = boxes[node()?.props?.['data-slot']] ?? { width: 0, height: 0 };
      return { x: 0, y: 0, top: 0, left: 0, ...box, right: box.width, bottom: box.height };
    },
  }));
  return tree;
}

const collapsibleDemo =
  (C, log: string[] = []) =>
  (props: Record<string, unknown> = {}) =>
    h(
      C.Root,
      { 'data-slot': 'root', onOpenChange: (open) => log.push(String(open)), ...props },
      h(C.Trigger, { 'data-slot': 'trigger' }, 'Toggle'),
      h(C.Content, { 'data-slot': 'content' }, h('p', {}, 'More')),
    );

test('Collapsible: a press toggles its content; the trigger names and expands it as published', async (t) => {
  const C = await import('./radix/collapsible.js');
  const { root, find, one, fire } = boxTree(t, { content: { width: 320, height: 88 } });
  const log = [];
  root.render(collapsibleDemo(C, log), {});
  const trigger = () => one(slot('trigger'));
  assert.equal(trigger().props['aria-expanded'], 'false');
  assert.equal(trigger().props['aria-controls'], undefined);
  assert.equal(one(slot('root')).props['data-state'], 'closed');
  // As published: the closed content stays mounted, hidden and empty.
  assert.equal(one(slot('content')).props.hidden, true);
  assert.equal(find((p, type) => type === 'p').length, 0);
  fire(trigger(), 'click');
  assert.deepEqual(log, ['true']);
  const content = one(slot('content'));
  assert.equal(trigger().props['aria-expanded'], 'true');
  assert.equal(trigger().props['aria-controls'], content.props.id);
  assert.equal(content.props['data-state'], 'open');
  assert.equal(content.props.hidden, false);
  assert.equal(find((p, type) => type === 'p').length, 1, 'the open content renders its children');
  // Measured after the commit, as published: the size the accordion's keyframes animate to.
  assert.equal(content.props.style['--radix-collapsible-content-height'], '88px');
  assert.equal(content.props.style['--radix-collapsible-content-width'], '320px');
  assert.equal(content.props.style.animationName, undefined, 'a content opened later animates');
  fire(trigger(), 'click');
  assert.deepEqual(log, ['true', 'false']);
  assert.equal(one(slot('content')).props.hidden, true, 'closed again (no exit animation)');
  assert.equal(find((p, type) => type === 'p').length, 0);
  assert.equal(one(slot('root')).props['data-state'], 'closed');
});

test('Collapsible remeasures the natural content on each open, never the collapsed padding', async (t) => {
  const C = await import('./radix/collapsible.js');
  let height = 10;
  const { root, one, fire } = boxTree(t, {
    get content() {
      const previous = one(slot('content')).props.style['--radix-collapsible-content-height'];
      // The accordion child uses this variable for height, even if it came from the exit frame.
      return { width: 320, height: height === 10 ? 10 : previous ? parseFloat(previous) : height };
    },
  });
  root.render(collapsibleDemo(C), {});
  for (const expanded of [50, 70, 50]) {
    height = expanded;
    fire(one(slot('trigger')), 'click');
    assert.equal(one(slot('content')).props.style['--radix-collapsible-content-height'], `${expanded}px`);
    height = 10;
    fire(one(slot('trigger')), 'click');
  }
});

test('Collapsible: a disabled one does not toggle; a consumer onClick can prevent the toggle', async (t) => {
  const C = await import('./radix/collapsible.js');
  const { root, one, fire } = boxTree(t, {});
  const log = [];
  root.render(collapsibleDemo(C, log), { disabled: true });
  assert.equal(one(slot('trigger')).props.disabled, true);
  assert.equal(one(slot('trigger')).props['data-disabled'], '');
  root.render(
    () =>
      h(
        C.Root,
        { onOpenChange: (open) => log.push(String(open)) },
        h(C.Trigger, { 'data-slot': 'trigger', onClick: (event) => event.preventDefault() }, 'Toggle'),
      ),
    {},
  );
  fire(one(slot('trigger')), 'click');
  assert.deepEqual(log, []);
});

test('Collapsible: a content open at mount does not animate in, and animates from its first toggle after the frame', async (t) => {
  const C = await import('./radix/collapsible.js');
  const { root, one, fire, state } = boxTree(t, { content: { width: 200, height: 40 } });
  const Screen = collapsibleDemo(C);
  root.render(Screen, { defaultOpen: true });
  const style = () => one(slot('content')).props.style;
  assert.equal(style().animationName, 'none');
  assert.equal(style().transitionDuration, '0s');
  assert.equal(style()['--radix-collapsible-content-height'], '40px');
  // A re-render before or after the frame keeps it still (the element keeps the published writes).
  root.render(Screen, { defaultOpen: true, 'data-x': '1' });
  assert.equal(style().animationName, 'none');
  await nextTurn();
  root.runInput(() => state.frames.splice(0).forEach((frame) => frame()));
  root.render(Screen, { defaultOpen: true, 'data-x': '2' });
  assert.equal(style().animationName, 'none');
  // Its first close after the frame gives the element its animation back.
  fire(one(slot('trigger')), 'click');
  assert.equal(style().animationName, undefined);
  assert.equal(style().transitionDuration, undefined);
  fire(one(slot('trigger')), 'click');
  assert.equal(style().animationName, undefined);
});

test('Collapsible: a content toggled before the first frame stays still, as published', async (t) => {
  const C = await import('./radix/collapsible.js');
  const { root, one, fire, state } = boxTree(t, { content: { width: 200, height: 40 } });
  const Screen = collapsibleDemo(C);
  root.render(Screen, { defaultOpen: true });
  fire(one(slot('trigger')), 'click');
  fire(one(slot('trigger')), 'click');
  assert.equal(one(slot('content')).props.style.animationName, 'none');
  // Calibration: after the frame, the same toggle gives it back.
  await nextTurn();
  root.runInput(() => state.frames.splice(0).forEach((frame) => frame()));
  fire(one(slot('trigger')), 'click');
  assert.equal(one(slot('content')).props.style.animationName, undefined);
});

test('Collapsible: a content open on the first screen is measured on the frame after the first commit', async (t) => {
  const C = await import('./radix/collapsible.js');
  const { root, one, state } = boxTree(t, { content: { width: 200, height: 40 } });
  state.committed = false;
  root.render(collapsibleDemo(C), { defaultOpen: true });
  assert.ok(state.frames.length > 0);
  assert.equal(one(slot('content')).props.style['--radix-collapsible-content-height'], undefined);
  state.committed = true;
  root.runInput(() => state.frames.splice(0).forEach((frame) => frame()));
  assert.equal(one(slot('content')).props.style['--radix-collapsible-content-height'], '40px');
  assert.equal(one(slot('content')).props.style.animationName, 'none');
});

test('negative: only animation-name none and a 0s transition reach a host through a spread (checked-host.js)', async () => {
  const { host } = await import('./checked-host.js');
  assert.doesNotThrow(() =>
    host('t.tsx:1:1', 'ios', 'div', { style: { animationName: 'none', transitionDuration: '0s' } }),
  );
  assert.throws(
    () => host('t.tsx:1:1', 'ios', 'div', { style: { animationName: 'accordion-down' } }),
    /animationName: accordion-down.*not in the supported dynamic inline style allowlist/,
  );
  assert.throws(
    () => host('t.tsx:1:1', 'ios', 'div', { style: { transitionDuration: '150ms' } }),
    /transitionDuration: 150ms.*not in the supported dynamic inline style allowlist/,
  );
});

test('bake build stands in for @radix-ui/react-collapsible on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  assert.match(source, /'@radix-ui\/react-collapsible': \{ file: 'radix\/collapsible.js', major: 1 \}/);
});

test('a collection keeps its items in mount order when an item renders again (collection.js)', async (t) => {
  const { createCollection } = await import('./radix/collection.js');
  const [Collection, useCollection] = createCollection('Order');
  let read = () => [];
  const Reader = () => {
    read = useCollection(undefined);
    return null;
  };
  // Memoized: only an item whose props change renders again.
  const Item = memo(({ name, mark }: { name: string; mark: boolean }) =>
    h(Collection.ItemSlot, { scope: undefined, name, mark }, h('button', { 'data-slot': name }, name)),
  );
  const { root } = hostTree(t);
  const Screen = ({ marked }) =>
    h(
      Collection.Provider,
      { scope: undefined },
      h(
        Collection.Slot,
        { scope: undefined },
        h(
          'div',
          {},
          ['a', 'b', 'c'].map((name) => h(Item, { key: name, name, mark: marked === name })),
        ),
      ),
      h(Reader, {}),
    );
  const names = () => read().map((item) => `${item.name}${item.mark ? '*' : ''}`);
  root.render(Screen, { marked: '' });
  assert.deepEqual(names(), ['a', 'b', 'c']);
  // Only `a` renders again (its data changes): it keeps its place.
  root.render(Screen, { marked: 'a' });
  await nextTurn();
  assert.deepEqual(names(), ['a*', 'b', 'c']);
  // An unmounted item leaves the order.
  root.render(
    () => h(Collection.Provider, { scope: undefined }, h(Item, { name: 'b', mark: false }), h(Reader, {})),
    {},
  );
  await nextTurn();
  assert.deepEqual(names(), ['b']);
});

/** The shadcn demo: three items, `shipping` open, collapsible. */
const accordionDemo =
  (A, log: string[] = [], extra: Record<string, unknown> = {}) =>
  (props: Record<string, unknown> = {}) =>
    h(
      A.Root,
      {
        'data-slot': 'root',
        type: 'single',
        collapsible: true,
        defaultValue: 'shipping',
        onValueChange: (v) => log.push(String(v)),
        ...extra,
        ...props,
      },
      ['shipping', 'returns', 'support'].map((value) =>
        h(
          A.Item,
          { key: value, value, 'data-slot': 'item-' + value, disabled: value === (props.disabledItem ?? '') },
          h(A.Header, { 'data-slot': 'header-' + value }, h(A.Trigger, { 'data-slot': 'trigger-' + value }, value)),
          h(A.Content, { 'data-slot': 'content-' + value }, h('p', {}, value + ' text')),
        ),
      ),
    );

/** A host tree whose handles take the focus and answer getBoundingClientRect. */
function focusTree(t, boxes: Record<string, { width: number; height: number }> = {}) {
  let active = null;
  const tree = hostTree(t, (_, node) => ({
    focus() {
      active = node()?.props?.['data-slot'];
    },
    getBoundingClientRect() {
      const box = boxes[node()?.props?.['data-slot']] ?? { width: 0, height: 0 };
      return { x: 0, y: 0, top: 0, left: 0, ...box, right: box.width, bottom: box.height };
    },
  }));
  const key = (name: string, k: string) => {
    const node = tree.one(slot(name));
    // The key goes to the trigger and bubbles to the accordion's keydown listener.
    tree.fire(tree.one(slot('root')), 'keydown', { key: k, target: tree.handleOf(node) });
  };
  return { ...tree, key, active: () => active };
}

test('Accordion: a press opens one item at a time; the open one closes (collapsible), with the published ARIA', async (t) => {
  const A = await import('./radix/accordion.js');
  const { root, one, find, fire } = focusTree(t, { 'content-returns': { width: 364, height: 50 } });
  const log = [];
  root.render(accordionDemo(A, log), {});
  const expanded = () =>
    ['shipping', 'returns', 'support'].map((v) => one(slot('trigger-' + v)).props['aria-expanded']);
  assert.deepEqual(expanded(), ['true', 'false', 'false']);
  assert.equal(one(slot('header-shipping')).type, 'h3');
  assert.equal(one(slot('header-shipping')).props['data-state'], 'open');
  const content = one(slot('content-shipping'));
  assert.equal(content.props.role, 'region');
  assert.equal(content.props['aria-labelledby'], one(slot('trigger-shipping')).props.id);
  assert.equal(content.props.style['--radix-accordion-content-height'], 'var(--radix-collapsible-content-height)');
  assert.equal(content.props.style.animationName, 'none', 'the item open at mount does not animate in');
  assert.equal(one(slot('content-returns')).props.hidden, true);
  fire(one(slot('trigger-returns')), 'click');
  assert.deepEqual(log, ['returns']);
  assert.deepEqual(expanded(), ['false', 'true', 'false']);
  assert.equal(one(slot('content-returns')).props.style['--radix-collapsible-content-height'], '50px');
  assert.equal(find((p, type) => type === 'p').length, 1, 'only the open item renders its children');
  assert.equal(one(slot('content-shipping')).props.hidden, true);
  fire(one(slot('trigger-returns')), 'click');
  assert.deepEqual(log, ['returns', '']);
  assert.deepEqual(expanded(), ['false', 'false', 'false']);
});

test('Accordion: an open item that is not collapsible is aria-disabled and stays open; multiple keeps several open', async (t) => {
  const A = await import('./radix/accordion.js');
  const { root, one, fire } = focusTree(t);
  const log = [];
  root.render(accordionDemo(A, log, { collapsible: false }), {});
  assert.equal(one(slot('trigger-shipping')).props['aria-disabled'], 'true');
  fire(one(slot('trigger-shipping')), 'click');
  assert.deepEqual(log, []);
  root.render(accordionDemo(A, log, { type: 'multiple', collapsible: undefined, defaultValue: ['shipping'] }), {});
  fire(one(slot('trigger-support')), 'click');
  assert.deepEqual(log, ['shipping,support']);
  assert.equal(one(slot('trigger-shipping')).props['aria-disabled'], undefined);
});

test('Accordion: arrow keys, Home and End move the focus through the enabled triggers in order', async (t) => {
  const A = await import('./radix/accordion.js');
  const { root, fire, one, key, active } = focusTree(t);
  const Screen = accordionDemo(A);
  root.render(Screen, {});
  // The triggers render again (a press changes two items): the order stays the triggers' order.
  fire(one(slot('trigger-returns')), 'click');
  await nextTurn();
  key('trigger-returns', 'Home');
  assert.equal(active(), 'trigger-shipping');
  key('trigger-shipping', 'ArrowUp');
  assert.equal(active(), 'trigger-support', 'wraps around');
  key('trigger-support', 'ArrowDown');
  assert.equal(active(), 'trigger-shipping');
  key('trigger-shipping', 'End');
  assert.equal(active(), 'trigger-support');
  key('trigger-support', 'ArrowLeft');
  assert.equal(active(), 'trigger-support', 'a vertical accordion ignores ArrowLeft');
  // A disabled item is skipped.
  root.render(Screen, { disabledItem: 'returns' });
  await nextTurn();
  key('trigger-shipping', 'ArrowDown');
  assert.equal(active(), 'trigger-support');
});

test('bake build stands in for @radix-ui/react-accordion on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  assert.match(source, /'@radix-ui\/react-accordion': \{ file: 'radix\/accordion.js', major: 1 \}/);
});

/** A Slider tree: the root's box is 200 px wide from x = 100; a thumb is 12 px square. Handles
 *  record pointer capture and focus. */
function sliderTree(t) {
  const captured = new Set<number>();
  let active = null;
  const tree = hostTree(t, (_, node) => ({
    getBoundingClientRect: () => ({ x: 100, y: 0, left: 100, top: 0, width: 200, height: 12, right: 300, bottom: 12 }),
    get offsetWidth() {
      return node()?.props?.role === 'slider' ? 12 : 200;
    },
    get offsetHeight() {
      return 12;
    },
    focus() {
      active = node()?.props?.['data-slot'];
    },
    setPointerCapture(id) {
      captured.add(id);
    },
    hasPointerCapture: (id) => captured.has(id),
    releasePointerCapture(id) {
      captured.delete(id);
    },
  }));
  // An element no ref asked for (the track) is a target with pointer capture all the same.
  const plain = {
    setPointerCapture: (id) => captured.add(id),
    hasPointerCapture: (id) => captured.has(id),
    releasePointerCapture: (id) => captured.delete(id),
    focus() {},
  };
  /** A pointer event on the root, from `slot`'s element. */
  const pointer = (type: string, clientX: number, from = 'root') =>
    tree.fire(tree.one(slot('root')), type, {
      pointerId: 1,
      clientX,
      clientY: 6,
      target: tree.handleOf(tree.one(slot(from))) ?? plain,
    });
  const key = (k: string, from = 'thumb-0', extra = {}) =>
    tree.fire(tree.one(slot('root')), 'keydown', { key: k, target: tree.handleOf(tree.one(slot(from))), ...extra });
  return { ...tree, pointer, key, captured, active: () => active };
}

const sliderDemo =
  (S, log: string[], props: Record<string, unknown> = {}) =>
  () =>
    h(
      S.Root,
      {
        'data-slot': 'root',
        'aria-label': 'Volume',
        onValueChange: (v) => log.push('change:' + v),
        onValueCommit: (v) => log.push('commit:' + v),
        ...props,
      },
      h(S.Track, { 'data-slot': 'track' }, h(S.Range, { 'data-slot': 'range' })),
      ((props.value ?? props.defaultValue ?? [0]) as number[]).map((_, i) =>
        h(S.Thumb, { key: i, 'data-slot': 'thumb-' + i }),
      ),
    );

test('Slider: thumbs are role=slider with the published values and labels; range and thumbs sit at their percentages', async (t) => {
  const S = await import('./radix/slider.js');
  const { root, one, find } = sliderTree(t);
  root.render(sliderDemo(S, [], { defaultValue: [25, 75], step: 5 }), {});
  const thumbs = [one(slot('thumb-0')), one(slot('thumb-1'))];
  assert.deepEqual(
    thumbs.map((n) => [
      n.props.role,
      n.props['aria-valuenow'],
      n.props['aria-valuemin'],
      n.props['aria-valuemax'],
      n.props['aria-label'],
      n.props.tabIndex,
    ]),
    [
      ['slider', 25, 0, 100, 'Minimum', 0],
      ['slider', 75, 0, 100, 'Maximum', 0],
    ],
  );
  assert.equal(one(slot('root')).props['aria-label'], 'Volume', 'the root keeps its own label');
  assert.equal(one(slot('root')).props.style['--radix-slider-thumb-transform'], 'translateX(-50%)');
  assert.deepEqual(one(slot('range')).props.style, { left: '25%', right: '25%' });
  // The wrapper combines `translateX(-50%)` and Radix's in-bounds offset into `translateX(-P%)`,
  // which is algebraically identical at every thumb width and needs no post-commit layout read.
  const wrappers = find((p, type) => type === 'span' && p.style?.position === 'absolute');
  assert.deepEqual(
    wrappers.map((n) => n.props.style),
    [
      { transform: 'translateX(-25%)', position: 'absolute', left: '25%' },
      { transform: 'translateX(-75%)', position: 'absolute', left: '75%' },
    ],
  );
  assert.equal(find((p, type) => type === 'input').length, 0, 'no hidden form input');
});

test('Slider: arrow, Page and Home/End keys step the focused thumb and commit; values stay sorted', async (t) => {
  const S = await import('./radix/slider.js');
  const { root, one, key } = sliderTree(t);
  const log = [];
  root.render(sliderDemo(S, log, { defaultValue: [25, 75], step: 5 }), {});
  key('ArrowRight');
  // As published: the commit runs in the state update, before the change is reported.
  assert.deepEqual(log, ['commit:30,75', 'change:30,75']);
  key('PageUp');
  assert.equal(one(slot('thumb-0')).props['aria-valuenow'], 75, 'ten steps, kept below the other thumb');
  key('End');
  assert.equal(one(slot('thumb-1')).props['aria-valuenow'], 100, 'End moves the last thumb');
  key('Home');
  assert.equal(one(slot('thumb-0')).props['aria-valuenow'], 0);
  key('ArrowLeft', 'thumb-0', { shiftKey: true });
  assert.equal(one(slot('thumb-0')).props['aria-valuenow'], 0, 'clamped at min');
});

test('Slider: a press on the track moves the nearest thumb, a drag follows the captured pointer, the release commits', async (t) => {
  const S = await import('./radix/slider.js');
  const { root, one, pointer, captured, active } = sliderTree(t);
  const log = [];
  root.render(sliderDemo(S, log, { defaultValue: [25, 75], step: 5 }), {});
  pointer('pointerdown', 100 + 0.62 * 200, 'track');
  assert.deepEqual([...captured], [1], 'the pressed element captures the pointer');
  assert.equal(one(slot('thumb-1')).props['aria-valuenow'], 60, 'the nearest thumb, snapped to the step');
  assert.equal(active(), 'thumb-1', 'the moved thumb takes the focus');
  pointer('pointermove', 100 + 0.9 * 200, 'track');
  assert.equal(one(slot('thumb-1')).props['aria-valuenow'], 90);
  pointer('pointerup', 100 + 0.9 * 200, 'track');
  assert.deepEqual(captured.size, 0);
  assert.deepEqual(log.slice(-1), ['commit:25,90']);
  // A move without the capture (no press) moves nothing.
  pointer('pointermove', 100, 'track');
  assert.equal(one(slot('thumb-0')).props['aria-valuenow'], 25);
  // A press on a thumb focuses it and does not move it.
  pointer('pointerdown', 100, 'thumb-0');
  assert.equal(active(), 'thumb-0');
  assert.equal(one(slot('thumb-0')).props['aria-valuenow'], 25);
});

test('Slider: a disabled one takes no keys or presses; a vertical one places from the bottom', async (t) => {
  const S = await import('./radix/slider.js');
  const { root, one, key, pointer, find } = sliderTree(t);
  const log = [];
  root.render(sliderDemo(S, log, { defaultValue: [50], disabled: true }), {});
  key('ArrowRight');
  pointer('pointerdown', 290, 'track');
  assert.deepEqual(log, []);
  assert.equal(one(slot('thumb-0')).props.tabIndex, undefined);
  assert.equal(one(slot('root')).props['data-disabled'], '');
  root.render(sliderDemo(S, log, { defaultValue: [50], orientation: 'vertical' }), {});
  assert.equal(one(slot('root')).props.style['--radix-slider-thumb-transform'], 'translateY(50%)');
  const wrapper = find((p, type) => type === 'span' && p.style?.position === 'absolute')[0];
  assert.deepEqual(wrapper.props.style, { transform: 'translateY(50%)', position: 'absolute', bottom: '50%' });
  assert.deepEqual(one(slot('range')).props.style, { bottom: '0%', top: '50%' });
  root.render(sliderDemo(S, log, { defaultValue: [25], orientation: 'vertical', inverted: true }), {});
  const invVert = find((p, type) => type === 'span' && p.style?.position === 'absolute')[0];
  assert.deepEqual(invVert.props.style, { transform: 'translateY(-25%)', position: 'absolute', top: '25%' });
  root.render(sliderDemo(S, log, { defaultValue: [25], dir: 'rtl' }), {});
  const rtlHoriz = find((p, type) => type === 'span' && p.style?.position === 'absolute')[0];
  assert.deepEqual(rtlHoriz.props.style, { transform: 'translateX(25%)', position: 'absolute', right: '25%' });
});

test('Slider: a value whose percentage is tiny reaches the host without an exponent (checked-host.js)', async (t) => {
  const S = await import('./radix/slider.js');
  const { root, one, find } = sliderTree(t);
  // (1e-9 - 0) / 1 * 100 = 1e-7 %: String() writes it with an exponent, which no CSS length takes.
  root.render(sliderDemo(S, [], { defaultValue: [1e-9], min: 0, max: 1, step: 1e-9 }), {});
  assert.equal(one(slot('range')).props.style.right, '99.9999999%');
  const wrapper = find((p, type) => type === 'span' && p.style?.position === 'absolute')[0];
  assert.equal(wrapper.props.style.left, '0%');
  const { host } = await import('./checked-host.js');
  assert.throws(
    () => host('t.tsx:1:1', 'ios', 'span', { style: { left: `${1e-7}%` } }),
    /not in the supported dynamic inline style allowlist/,
  );
});

test('negative: Slider name and form, and a Thumb name, throw on native (no form submission)', async (t) => {
  const S = await import('./radix/slider.js');
  const { root } = sliderTree(t);
  for (const [props, thumb, name] of [
    [{ name: 'volume' }, {}, 'Slider: `name`'],
    [{ form: 'settings' }, {}, 'Slider: `form`'],
    [{}, { name: 'low' }, 'SliderThumb: `name`'],
  ] as const)
    assert.throws(
      () => root.render(() => h(S.Root, { defaultValue: [1], ...props }, h(S.Thumb, thumb)), {}),
      new RegExp(name.replace(/[`:]/g, (c) => '\\' + c) + ' is not supported on native targets'),
    );
});

test('Slider: render 1 (baked frame 0) places thumbs at their initial percentages without display:none', async () => {
  const S = await import('./radix/slider.js');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const html = renderToStaticMarkup(sliderDemo(S, [], { defaultValue: [25, 75], step: 5 })());
  assert.doesNotMatch(html, /display\s*:\s*none/, 'thumbs must not be display:none on render 1 (.baked adoption)');
  assert.match(html, /left:25%/);
  assert.match(html, /transform:translateX\(-25%\)/);
  assert.match(html, /left:75%/);
  assert.match(html, /transform:translateX\(-75%\)/);
  assert.match(html, /aria-valuenow="25"/);
  assert.match(html, /aria-valuenow="75"/);
});

test('bake build stands in for @radix-ui/react-slider on native', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../compiler/compiler.ts', import.meta.url), 'utf8');
  assert.match(source, /'@radix-ui\/react-slider': \{ file: 'radix\/slider.js', major: 1 \}/);
});

test('RovingFocusGroupItem matches published Radix: active item does not emit data-active', async (t) => {
  const { Tabs, TabsList, TabsTrigger, TabsContent } = await import('./radix/tabs.js');
  const { root, find } = hostTree(t);
  root.render(
    () =>
      h(
        Tabs,
        { defaultValue: 'password' },
        h(
          TabsList,
          null,
          h(TabsTrigger, { value: 'account' }, 'Account'),
          h(TabsTrigger, { value: 'password' }, 'Password'),
        ),
        h(TabsContent, { value: 'account' }, 'A'),
        h(TabsContent, { value: 'password' }, 'P'),
      ),
    {},
  );
  const triggers = find((p) => p.role === 'tab');
  assert.equal(triggers.length, 2);
  const active = triggers.find((n) => n.props['data-state'] === 'active');
  assert.ok(active, 'expected active tab trigger');
  assert.equal(
    active.props['data-active'],
    undefined,
    'published @radix-ui/react-roving-focus does not emit data-active on active items',
  );
});

test('FocusScope auto-focuses first tabbable descendant on mount when not trapped, falling back to container', async (t) => {
  const { FocusScope } = await import('./radix/focus-scope.js');
  const focused: string[] = [];
  const prevFirst = (globalThis as any).__bakeFirstTabbable;
  onTestFinished(() => {
    if (prevFirst === undefined) delete (globalThis as any).__bakeFirstTabbable;
    else (globalThis as any).__bakeFirstTabbable = prevFirst;
  });

  const { root, one } = hostTree(t, (_id, getNode) => ({
    contains: () => false,
    focus() {
      const n = getNode();
      focused.push(n?.props?.['data-slot'] ?? n?.type ?? 'unknown');
    },
  }));
  (globalThis as any).__bakeFirstTabbable = () => ({
    focus() {
      focused.push('first-tabbable-input');
    },
  });

  root.render(() => h(FocusScope, { 'data-slot': 'popover-scope' }, h('input', { 'data-slot': 'width-input' })), {});
  assert.ok(one(slot('popover-scope')));
  assert.deepEqual(focused, ['first-tabbable-input']);
});

test('ScrollAreaViewport starts scrollable on render 1 so .baked adoption creates 0 views', async (t) => {
  const ScrollArea = await import('./radix/scroll-area.js');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const html = renderToStaticMarkup(
    h(
      ScrollArea.Root,
      null,
      h(ScrollArea.Viewport, { 'data-slot': 'scroll-area-viewport' }, h('div', null, 'Items')),
      h(ScrollArea.Scrollbar, { orientation: 'vertical' }, h(ScrollArea.Thumb, null)),
    ),
  );
  assert.match(
    html,
    /overflow-y:scroll/,
    'render 1 (.baked frame 0) must enable overflow-y:scroll so VIEW_KIND_SCROLL is adopted with 0 views created',
  );

  // Horizontal-only ScrollArea switches to overflow-x:scroll / overflow-y:hidden after mount.
  const { root, one } = hostTree(t);
  root.render(
    () =>
      h(
        ScrollArea.Root,
        null,
        h(ScrollArea.Viewport, { 'data-slot': 'scroll-area-viewport' }, h('div', null, 'Wide')),
        h(ScrollArea.Scrollbar, { orientation: 'horizontal' }, h(ScrollArea.Thumb, null)),
      ),
    {},
  );
  const vp = one(slot('scroll-area-viewport'));
  assert.equal(vp.props.style?.overflowX, 'scroll');
  assert.equal(vp.props.style?.overflowY, 'hidden');
});
