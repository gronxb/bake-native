import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as React from 'react';
import { createElement as h } from 'react';
import { onTestFinished, test } from 'vitest';
import { installVisibility } from '../../core/src/visibility.js';

const here = new URL('.', import.meta.url);
const app = createRequire(new URL('../../../examples/react-shadcn/package.json', import.meta.url));
const dialog = pathToFileURL(app.resolve('@radix-ui/react-dialog')).href;
const NATIVE_RADIX: Record<string, string> = {
  'react-dom': new URL('./dom.js', here).href,
  '@radix-ui/primitive': new URL('./radix/primitive.js', here).href,
  '@radix-ui/react-portal': new URL('./radix/portal.js', here).href,
  '@radix-ui/react-presence': new URL('./radix/presence.js', here).href,
  '@radix-ui/react-focus-scope': new URL('./radix/focus-scope.js', here).href,
  '@radix-ui/react-focus-guards': new URL('./radix/focus-guards.js', here).href,
  '@radix-ui/react-dismissable-layer': new URL('./radix/dismissable-layer.js', here).href,
  '@radix-ui/react-use-layout-effect': new URL('./radix/use-layout-effect.js', here).href,
  'react-remove-scroll': new URL('./radix/remove-scroll.js', here).href,
  'aria-hidden': new URL('./radix/aria-hidden.js', here).href,
};
registerHooks({
  resolve(specifier, context, next) {
    if (NATIVE_RADIX[specifier] && context.parentURL?.includes('radix-ui')) {
      return { url: NATIVE_RADIX[specifier], shortCircuit: true };
    }
    return next(specifier, specifier.startsWith('@radix-ui/') ? { ...context, parentURL: dialog } : context);
  },
});

// Load native-reconciler through Node's module graph so Radix's Portal shares its `portalRoot`.
const localRequire = createRequire(import.meta.url);
const { reactRenderer, flushSync } = localRequire('./native-reconciler.js');

const nativeDoc = installVisibility({}, new Map());

function hostTree(extendHandle?: (id: number, node: () => any) => object) {
  const state = {
    committed: true,
    frames: [] as Array<() => void>,
    style: { animationName: 'none', display: 'block' },
  };
  const globals: Record<string, any> = {
    document: {
      activeElement: null,
      body: { style: {} },
      addEventListener: (type: string, fn: any, options: any) => nativeDoc.addEventListener(type, fn, options),
      removeEventListener: (type: string, fn: any, options: any) => nativeDoc.removeEventListener(type, fn, options),
    },
    getComputedStyle: () => state.style,
    requestAnimationFrame: (fn: () => void) => state.frames.push(fn),
    cancelAnimationFrame: (id: number) => {
      state.frames[id - 1] = () => {};
    },
  };
  const before = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const nodes = new Map<number, any>();
  const handles = new Map<number, any>();
  const live = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (prop: string) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance(_: any, id: number) {
      if (!handles.has(id))
        handles.set(
          id,
          Object.defineProperties(
            {
              id,
              focus() {},
              blur() {},
              contains() {
                return false;
              },
              setPointerCapture() {},
              releasePointerCapture() {},
              getBoundingClientRect: () => ({
                x: 0,
                y: 0,
                width: 400,
                height: 200,
                left: 0,
                top: 0,
                right: 400,
                bottom: 200,
              }),
              addEventListener() {},
              removeEventListener() {},
            },
            Object.getOwnPropertyDescriptors(extendHandle?.(id, () => nodes.get(id)) ?? {}),
          ),
        );
      return handles.get(id);
    },
    prepareBatch: (_: any, batch: any) => ({
      apply() {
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
  onTestFinished(() => {
    live.dispose();
    for (const [key, was] of before) {
      if (was) Object.defineProperty(globalThis, key, was);
      else delete (globalThis as any)[key];
    }
  });
  const find = (predicate: (props: any, type: string) => boolean) =>
    [...nodes.values()].filter((n) => predicate(n.props ?? {}, n.type));
  const one = (predicate: (props: any, type: string) => boolean) => {
    const found = find(predicate);
    assert.equal(found.length, 1, `expected one host node, found ${found.length}`);
    return found[0];
  };
  const fire = (node: any, type: string, payload: Record<string, any> = {}) => {
    const listener = node.events.get(type);
    assert.ok(listener, `<${node.type}> has no ${type} listener`);
    const handle = handles.get(node.id) ?? { id: node.props.id ?? node };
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
  return { root: live, find, one, fire, state };
}

test('vaul Drawer opens, sets direction & vaul data attributes, calls onClose, and closes via Close', async () => {
  const { Drawer } = await import('./compat/vaul.js');
  const { root, find, one, fire } = hostTree();
  let closedCount = 0;
  const openStates: boolean[] = [];

  const Screen = ({ direction }: { direction?: 'top' | 'bottom' | 'left' | 'right' }) =>
    h(
      Drawer.Root,
      {
        direction,
        onOpenChange: (o: boolean) => openStates.push(o),
        onClose: () => {
          closedCount++;
        },
      },
      h(Drawer.Trigger, { 'data-slot': 'trigger' }, 'Open'),
      h(
        Drawer.Portal,
        null,
        h(Drawer.Overlay, { 'data-slot': 'overlay' }),
        h(
          Drawer.Content,
          { 'data-slot': 'content' },
          h(Drawer.Handle, { 'data-slot': 'handle' }),
          h(Drawer.Title, null, 'Goal'),
          h(Drawer.Description, null, 'Set your goal'),
          h(Drawer.Close, { 'data-slot': 'close' }, 'Done'),
        ),
      ),
    );

  root.render(Screen, {});
  assert.equal(find((p) => p['data-slot'] === 'content').length, 0);

  fire(
    one((p) => p['data-slot'] === 'trigger'),
    'click',
  );
  assert.deepEqual(openStates, [true]);
  const content = one((p) => p['data-slot'] === 'content');
  assert.equal(content.props['data-vaul-drawer'], '');
  assert.equal(content.props['data-vaul-drawer-direction'], 'bottom');
  assert.equal(content.props.role, 'dialog');
  assert.equal(one((p) => p['data-slot'] === 'overlay').props['data-vaul-overlay'], '');
  assert.equal(one((p) => p['data-slot'] === 'handle').props['data-vaul-handle'], '');

  // Direction update propagates to data-vaul-drawer-direction.
  root.render(Screen, { direction: 'right' });
  assert.equal(one((p) => p['data-slot'] === 'content').props['data-vaul-drawer-direction'], 'right');

  fire(
    one((p) => p['data-slot'] === 'close'),
    'click',
  );
  assert.deepEqual(openStates, [true, false]);
  assert.equal(closedCount, 1);
  assert.equal(find((p) => p['data-slot'] === 'content').length, 0);
});

test('vaul Drawer.Overlay sets pointerEvents none while closing so fading scrims do not block taps', async () => {
  const { Drawer } = await import('./compat/vaul.js');
  const { root, one } = hostTree();

  const Screen = ({ open }: { open: boolean }) =>
    h(
      Drawer.Root,
      { open },
      h(Drawer.Portal, { forceMount: true }, h(Drawer.Overlay, { 'data-slot': 'overlay', forceMount: true })),
    );

  root.render(Screen, { open: true });
  assert.equal(one((p) => p['data-slot'] === 'overlay').props.style?.pointerEvents, 'auto');

  root.render(Screen, { open: false });
  assert.equal(one((p) => p['data-slot'] === 'overlay').props.style?.pointerEvents, 'none');
});

test('vaul Drawer respects dismissible=false on Escape', async () => {
  const { Drawer } = await import('./compat/vaul.js');
  const { root, one, fire } = hostTree();

  const Screen = () =>
    h(
      Drawer.Root,
      { defaultOpen: true, dismissible: false },
      h(
        Drawer.Portal,
        null,
        h(Drawer.Overlay, null),
        h(
          Drawer.Content,
          { 'data-slot': 'content' },
          h(Drawer.Title, null, 'Locked'),
          h(Drawer.Description, null, 'Cannot dismiss'),
        ),
      ),
    );

  root.render(Screen, {});
  const content = one((p) => p['data-slot'] === 'content');
  fire(content, 'keydown', { key: 'Escape' });
  assert.ok(
    one((p) => p['data-slot'] === 'content'),
    'non-dismissible drawer stays open on Escape',
  );
});

test('vaul Drawer fails closed on unsupported native options', async () => {
  const { Drawer } = await import('./compat/vaul.js');
  const { root } = hostTree();

  const badRoots: Array<[string, Record<string, any>]> = [
    ['direction="diagonal"', { direction: 'diagonal' }],
    ['snapPoints', { snapPoints: [0.5, 1] }],
    ['activeSnapPoint', { activeSnapPoint: 0.5 }],
    ['setActiveSnapPoint', { setActiveSnapPoint: () => {} }],
    ['fadeFromIndex', { fadeFromIndex: 0 }],
    ['snapToSequentialPoint', { snapToSequentialPoint: true }],
    ['shouldScaleBackground', { shouldScaleBackground: true }],
    ['setBackgroundColorOnScale', { setBackgroundColorOnScale: false }],
    ['onDrag', { onDrag: () => {} }],
    ['onRelease', { onRelease: () => {} }],
    ['closeThreshold', { closeThreshold: 0.5 }],
    ['handleOnly', { handleOnly: true }],
    ['fixed', { fixed: true }],
    ['nested', { nested: true }],
    ['onAnimationEnd', { onAnimationEnd: () => {} }],
    ['container', { container: {} }],
  ];

  for (const [label, props] of badRoots) {
    assert.throws(
      () => root.render(() => h(Drawer.Root, props, h(Drawer.Trigger, null, 'Open')), {}),
      /vaul/i,
      `expected Drawer.Root with ${label} to fail closed`,
    );
  }

  assert.throws(
    () => root.render(() => h(Drawer.NestedRoot, null, h(Drawer.Trigger, null, 'Nested')), {}),
    /NestedRoot/,
  );

  assert.throws(
    () =>
      root.render(
        () =>
          h(
            Drawer.Root,
            { defaultOpen: true },
            h(Drawer.Portal, { container: {} as any }, h(Drawer.Content, null, h(Drawer.Title, null, 'T'))),
          ),
        {},
      ),
    /container/,
  );

  assert.throws(
    () =>
      root.render(
        () =>
          h(
            Drawer.Root,
            { defaultOpen: true },
            h(
              Drawer.Portal,
              null,
              h(Drawer.Content, null, h(Drawer.Handle, { preventCycle: true }), h(Drawer.Title, null, 'T')),
            ),
          ),
        {},
      ),
    /preventCycle/,
  );
});

test('react-resizable-panels Group/Panel/Separator size panels, resize via keyboard and pointer, and report Layout maps', async () => {
  const { Group, Panel, Separator } = await import('./compat/react-resizable-panels.js');
  const { root, one, fire } = hostTree();
  const layouts: Array<Record<string, number>> = [];
  const committed: Array<Record<string, number>> = [];

  const Screen = () =>
    h(
      Group,
      {
        orientation: 'horizontal',
        onLayoutChange: (layout: Record<string, number>) => layouts.push(layout),
        onLayoutChanged: (layout: Record<string, number>) => committed.push(layout),
      },
      h(Panel, { id: 'left', defaultSize: '50%', minSize: '20%', maxSize: '80%', 'data-slot': 'p1' }, 'One'),
      h(Separator, { 'data-slot': 'sep' }),
      h(Panel, { id: 'right', defaultSize: '50%', minSize: '20%', 'data-slot': 'p2' }, 'Two'),
    );

  root.render(Screen, {});
  const p1 = one((p) => p['data-slot'] === 'p1');
  const p2 = one((p) => p['data-slot'] === 'p2');
  const sep = one((p) => p['data-slot'] === 'sep');
  assert.equal(p1.props.style.flexGrow, 50);
  assert.equal(p1.props.style.minHeight, 0);
  assert.equal(p1.props.style.minWidth, 0);
  assert.equal(p1.props.style.maxHeight, '100%');
  assert.equal(p1.props.style.maxWidth, '100%');
  assert.equal(p2.props.style.flexGrow, 50);
  assert.equal(sep.props.role, 'separator');
  assert.equal(sep.props['aria-orientation'], 'vertical');
  assert.equal(sep.props['aria-valuenow'], 50);
  assert.equal(sep.props['aria-valuemin'], 20);
  assert.equal(sep.props['aria-valuemax'], 80);

  // ArrowRight steps by 5% (matching v4 default).
  fire(sep, 'keydown', { key: 'ArrowRight' });
  assert.equal(one((p) => p['data-slot'] === 'p1').props.style.flexGrow, 55);
  assert.equal(one((p) => p['data-slot'] === 'p2').props.style.flexGrow, 45);
  assert.equal(one((p) => p['data-slot'] === 'sep').props['aria-valuenow'], 55);
  assert.deepEqual(layouts.at(-1), { left: 55, right: 45 });
  assert.deepEqual(committed.at(-1), { left: 55, right: 45 });

  // Home jumps to minSize (20%), End jumps to maxSize (80%).
  fire(
    one((p) => p['data-slot'] === 'sep'),
    'keydown',
    { key: 'Home' },
  );
  assert.equal(one((p) => p['data-slot'] === 'p1').props.style.flexGrow, 20);
  fire(
    one((p) => p['data-slot'] === 'sep'),
    'keydown',
    { key: 'End' },
  );
  assert.equal(one((p) => p['data-slot'] === 'p1').props.style.flexGrow, 80);

  // Pointer drag moves boundary proportionally to group width (400px -> -40px = -10%).
  fire(
    one((p) => p['data-slot'] === 'sep'),
    'pointerdown',
    { pointerId: 1, clientX: 320, clientY: 50 },
  );
  fire(
    one((p) => p['data-slot'] === 'sep'),
    'pointermove',
    { pointerId: 1, clientX: 280, clientY: 50 },
  );
  fire(
    one((p) => p['data-slot'] === 'sep'),
    'pointerup',
    { pointerId: 1, clientX: 280, clientY: 50 },
  );
  assert.equal(one((p) => p['data-slot'] === 'p1').props.style.flexGrow, 70);
  assert.equal(one((p) => p['data-slot'] === 'p2').props.style.flexGrow, 30);
});

test('react-resizable-panels fails closed on unsupported options and non-percentage units', async () => {
  const { Group, Panel, Separator, Workspace, Grid, useDefaultLayout } =
    await import('./compat/react-resizable-panels.js');
  const { root } = hostTree();

  assert.throws(() => root.render(() => h(Group, { orientation: 'diagonal' as any }), {}), /react-resizable-panels/);
  assert.throws(() => root.render(() => h(Group, { resizePreviewMode: 'separator' }), {}), /resizePreviewMode/);
  assert.throws(() => root.render(() => h(Group, { snapSizes: ['25%', '50%'] }), {}), /snapSizes/);
  assert.throws(() => root.render(() => h(Group, null, h(Panel, { defaultSize: 200 })), {}), /percentage/);
  assert.throws(() => root.render(() => h(Group, null, h(Panel, { defaultSize: '200px' })), {}), /percentage/);
  assert.throws(() => root.render(() => h(Group, null, h(Panel, { minSize: '10rem' })), {}), /percentage/);
  assert.throws(() => root.render(() => h(Group, null, h(Separator, { preview: h('div') })), {}), /preview/);
  assert.throws(() => root.render(() => h(Workspace as any), {}), /Workspace/);
  assert.throws(() => root.render(() => h(Grid as any), {}), /Grid/);
  assert.throws(() => useDefaultLayout({ id: 'test' }), /storage|localStorage/i);
});

test('input-otp OTPInput manages slots, focus/caret, pattern filtering, render prop and onComplete', async () => {
  const { OTPInput, OTPInputContext, REGEXP_ONLY_DIGITS } = await import('./compat/input-otp.js');
  const { root, one, fire } = hostTree();
  const changes: string[] = [];
  const completed: string[] = [];

  function Slots() {
    const ctx = React.useContext(OTPInputContext);
    return h(
      'div',
      { 'data-slot': 'slots', 'data-focused': String(ctx.isFocused) },
      ctx.slots.map((s: any, i: number) =>
        h('span', {
          key: i,
          'data-slot': `slot-${i}`,
          'data-active': String(s.isActive),
          'data-caret': String(s.hasFakeCaret),
          'data-char': s.char ?? '',
        }),
      ),
    );
  }

  const Screen = () =>
    h(
      OTPInput,
      {
        maxLength: 4,
        pattern: REGEXP_ONLY_DIGITS,
        onChange: (v: string) => changes.push(v),
        onComplete: (v: string) => completed.push(v),
      },
      h(Slots),
    );

  root.render(Screen, {});
  const input = one((p, t) => t === 'input' && p['data-input-otp'] === '');
  const slots = one((p) => p['data-input-otp-container'] === '');
  const overlay = one((p, t) => t === 'div' && p.style?.position === 'absolute' && p.style?.inset === 0);
  assert.equal(overlay.parent, slots.id);
  assert.equal(input.parent, overlay.id, 'the field must cover the slots without becoming another flex item');
  // UIKit excludes views at zero opacity from hit testing and accessibility.
  assert.ok((input.props.style.opacity ?? 1) > 0.01, 'the field over the slots must accept a real tap');
  assert.equal(input.props.autoComplete, 'one-time-code');
  assert.equal(input.props.inputMode, 'numeric');
  assert.equal(one((p) => p['data-slot'] === 'slot-0').props['data-active'], 'false');

  // Focus activates slot 0 with a fake caret.
  fire(input, 'focus');
  assert.equal(one((p) => p['data-slot'] === 'slot-0').props['data-active'], 'true');
  assert.equal(one((p) => p['data-slot'] === 'slot-0').props['data-caret'], 'true');

  // Non-digit rejected by REGEXP_ONLY_DIGITS.
  fire(
    one((p, t) => t === 'input'),
    'input',
    { target: { value: '12a' } },
  );
  assert.deepEqual(changes, []);

  // Valid digits update slots and move active slot.
  fire(
    one((p, t) => t === 'input'),
    'input',
    { target: { value: '12' } },
  );
  assert.deepEqual(changes, ['12']);
  assert.equal(one((p) => p['data-slot'] === 'slot-0').props['data-char'], '1');
  assert.equal(one((p) => p['data-slot'] === 'slot-1').props['data-char'], '2');
  assert.equal(one((p) => p['data-slot'] === 'slot-2').props['data-active'], 'true');
  assert.equal(one((p) => p['data-slot'] === 'slot-2').props['data-caret'], 'true');
  assert.deepEqual(completed, []);

  // Reaching maxLength triggers onComplete once and clips excess chars.
  fire(
    one((p, t) => t === 'input'),
    'input',
    { target: { value: '123456' } },
  );
  assert.deepEqual(changes, ['12', '1234']);
  assert.deepEqual(completed, ['1234']);
  assert.equal(one((p) => p['data-slot'] === 'slot-3').props['data-char'], '4');
  assert.equal(one((p) => p['data-slot'] === 'slot-3').props['data-caret'], 'false');

  // Blur clears active state.
  fire(
    one((p, t) => t === 'input'),
    'blur',
  );
  assert.equal(one((p) => p['data-slot'] === 'slot-3').props['data-active'], 'false');
});

test('input-otp OTPInput fails closed on unsupported native options', async () => {
  const { OTPInput } = await import('./compat/input-otp.js');
  const { root } = hostTree();

  const badProps: Array<[string, Record<string, any>]> = [
    ['maxLength=0', { maxLength: 0 }],
    ['pasteTransformer', { maxLength: 6, pasteTransformer: (s: string) => s }],
    ['noScriptCSSFallback', { maxLength: 6, noScriptCSSFallback: 'input {}' }],
    ['pushPasswordManagerStrategy="increase-width"', { maxLength: 6, pushPasswordManagerStrategy: 'increase-width' }],
    ['textAlign="center"', { maxLength: 6, textAlign: 'center' }],
    ['nonce', { maxLength: 6, nonce: 'abc' }],
    ['style', { maxLength: 6, style: { color: 'red' } }],
  ];
  for (const [label, props] of badProps) {
    assert.throws(
      () => root.render(() => h(OTPInput as any, props, h('div')), {}),
      /input-otp/i,
      `expected OTPInput with ${label} to fail closed`,
    );
  }
});

test('cmdk Command filters items, hides empty groups & separators, supports keyboard nav, vim bindings and useCommandState', async () => {
  const { Command, useCommandState } = await import('./compat/cmdk.js');
  const { root, find, one, fire } = hostTree();
  const selected: string[] = [];

  function CountBadge() {
    const count = useCommandState((s: any) => s.filtered.count);
    return h('span', { 'data-slot': 'count', 'data-count': String(count) });
  }

  const Screen = () =>
    h(
      Command,
      { label: 'Command Menu', loop: true },
      h(Command.Input, { placeholder: 'Search...' }),
      h(CountBadge),
      h(
        Command.List,
        null,
        h(Command.Empty, { 'data-slot': 'empty' }, 'No results found.'),
        h(
          Command.Group,
          { heading: 'Suggestions', 'data-slot': 'group-suggestions' },
          h(Command.Item, { 'data-slot': 'item-cal', onSelect: (v: string) => selected.push(v) }, 'Calendar'),
          h(
            Command.Item,
            { 'data-slot': 'item-calc', disabled: true, onSelect: (v: string) => selected.push(v) },
            'Calculator',
          ),
        ),
        h(Command.Separator, { 'data-slot': 'sep' }),
        h(
          Command.Group,
          { heading: 'Settings', 'data-slot': 'group-settings' },
          h(Command.Item, { 'data-slot': 'item-profile', onSelect: (v: string) => selected.push(v) }, 'Profile'),
          h(Command.Item, { 'data-slot': 'item-settings', onSelect: (v: string) => selected.push(v) }, 'Settings'),
        ),
      ),
    );

  root.render(Screen, {});
  const rootEl = one((p) => p['cmdk-root'] === '');
  const inputEl = one((p, t) => t === 'input' && p['cmdk-input'] === '');
  assert.equal(inputEl.props.role, 'combobox');
  assert.equal(find((p) => p['cmdk-group-heading'] === '').length, 2);
  assert.equal(one((p) => p['data-slot'] === 'count').props['data-count'], '4');
  assert.equal(find((p) => p['data-slot'] === 'sep').length, 1);
  assert.equal(find((p) => p['data-slot'] === 'empty').length, 0);

  // First enabled item is selected; unselected items publish data-selected="false" (matching cmdk).
  assert.equal(one((p) => p['data-slot'] === 'item-cal').props['data-selected'], 'true');
  assert.equal(one((p) => p['data-slot'] === 'item-profile').props['data-selected'], 'false');
  fire(rootEl, 'keydown', { key: 'ArrowDown' });
  assert.equal(one((p) => p['data-slot'] === 'item-cal').props['data-selected'], 'false');
  assert.equal(one((p) => p['data-slot'] === 'item-profile').props['data-selected'], 'true');

  // Vim binding Ctrl+N moves to Settings; Enter selects it.
  fire(
    one((p) => p['cmdk-root'] === ''),
    'keydown',
    { key: 'n', ctrlKey: true },
  );
  assert.equal(one((p) => p['data-slot'] === 'item-settings').props['data-selected'], 'true');
  fire(
    one((p) => p['cmdk-root'] === ''),
    'keydown',
    { key: 'Enter' },
  );
  assert.deepEqual(selected, ['Settings']);

  // Typing 'set' filters to Settings, hides Suggestions group and Separator.
  fire(
    one((p, t) => t === 'input'),
    'input',
    { target: { value: 'set' } },
  );
  assert.equal(find((p) => p['data-slot'] === 'item-settings').length, 1);
  assert.equal(find((p) => p['data-slot'] === 'item-cal').length, 0);
  assert.equal(one((p) => p['data-slot'] === 'group-suggestions').props.hidden, true);
  assert.equal(find((p) => p['data-slot'] === 'sep').length, 0);

  // Typing 'zzz' shows Empty.
  fire(
    one((p, t) => t === 'input'),
    'input',
    { target: { value: 'zzz' } },
  );
  assert.equal(find((p) => p['data-slot'] === 'empty').length, 1);
});

test('cmdk Command fails closed on unsupported native options', async () => {
  const { Command } = await import('./compat/cmdk.js');
  const { root } = hostTree();

  assert.throws(() => root.render(() => h(Command as any, { asChild: true }, h('div')), {}), /asChild/);
  assert.throws(
    () => root.render(() => h(Command.Dialog as any, { open: true, container: {} }, h('div')), {}),
    /container/,
  );
});

test('embla-carousel-react useEmblaCarousel scrolls slides, emits select/reInit, supports loop and swipe', async () => {
  const { default: useEmblaCarousel } = await import('./compat/embla-carousel-react.js');
  const slides = [0, 1, 2].map((i) => ({
    id: 100 + i,
    getBoundingClientRect: () => ({
      x: i * 200,
      y: 0,
      left: i * 200,
      top: 0,
      width: 200,
      height: 150,
      right: (i + 1) * 200,
      bottom: 150,
    }),
  }));
  const translations: Array<[number, number]> = [];
  const track = {
    id: 99,
    children: slides,
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 150, right: 200, bottom: 150 }),
    setTransform: (t: any) => translations.push([t._tx, t._ty]),
  };
  const vpListeners = new Map<string, Set<(e: any) => void>>();
  const { root } = hostTree((_id, getNode) => {
    const n = getNode();
    if (n?.props?.['data-slot'] !== 'vp') return {};
    return {
      children: [track],
      getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 150, right: 200, bottom: 150 }),
      addEventListener(type: string, fn: any) {
        let s = vpListeners.get(type);
        if (!s) vpListeners.set(type, (s = new Set()));
        s.add(fn);
      },
      removeEventListener(type: string, fn: any) {
        vpListeners.get(type)?.delete(fn);
      },
    };
  });

  let api: any;
  const events: string[] = [];

  function Demo({ loop = false }: { loop?: boolean }) {
    const [ref, embla] = useEmblaCarousel({ axis: 'x', loop });
    api = embla;
    React.useEffect(() => {
      if (!embla) return;
      const onSelect = () => events.push(`select:${embla.selectedScrollSnap()}`);
      const onReInit = () => events.push(`reInit:${embla.selectedScrollSnap()}`);
      embla.on('select', onSelect);
      embla.on('reInit', onReInit);
      return () => {
        embla.off('select', onSelect);
        embla.off('reInit', onReInit);
      };
    }, [embla]);
    return h('div', { ref, 'data-slot': 'vp' });
  }

  root.render(Demo, { loop: false });
  assert.ok(api, 'api initializes after viewport ref attaches');
  assert.equal(api.selectedScrollSnap(), 0);
  assert.equal(api.canScrollPrev(), false);
  assert.equal(api.canScrollNext(), true);
  assert.deepEqual(api.scrollSnapList(), [0, 0.5, 1]);

  api.scrollNext();
  assert.equal(api.selectedScrollSnap(), 1);
  assert.equal(api.previousScrollSnap(), 0);
  assert.equal(api.canScrollPrev(), true);
  assert.equal(api.canScrollNext(), true);
  assert.deepEqual(translations.at(-1), [-200, 0]);
  assert.deepEqual(events, ['select:1']);

  // Swipe left advances to slide 2.
  for (const fn of vpListeners.get('pointerdown') ?? []) fn({ clientX: 150, clientY: 50 });
  for (const fn of vpListeners.get('pointerup') ?? []) fn({ clientX: 50, clientY: 50 });
  assert.equal(api.selectedScrollSnap(), 2);
  assert.equal(api.canScrollNext(), false);
  assert.deepEqual(translations.at(-1), [-400, 0]);

  // Enabling loop re-inits and allows wrapping from 0 backwards to 2.
  root.render(Demo, { loop: true });
  assert.equal(api.canScrollPrev(), true);
  assert.equal(api.canScrollNext(), true);
  assert.ok(events.includes('reInit:0'));
  api.scrollPrev();
  assert.equal(api.selectedScrollSnap(), 2);
});

test('embla-carousel-react fails closed on unsupported options, plugins and internalEngine', async () => {
  const { default: useEmblaCarousel } = await import('./compat/embla-carousel-react.js');
  const { root } = hostTree();

  const badCalls: Array<[string, any, any?]> = [
    ['plugins', {}, [{ name: 'autoplay' }]],
    ['axis="z"', { axis: 'z' }],
    ['align="justify"', { align: 'justify' }],
    ['align=fn', { align: () => 0 }],
    ['direction="rtl"', { direction: 'rtl' }],
    ['dragFree', { dragFree: true }],
    ['breakpoints', { breakpoints: { '(min-width: 768px)': { active: false } } }],
    ['container', { container: '.track' }],
    ['slides', { slides: '.slide' }],
    ['slidesToScroll="auto"', { slidesToScroll: 'auto' }],
    ['watchDrag=fn', { watchDrag: () => true }],
    ['watchResize=fn', { watchResize: () => true }],
    ['inViewThreshold', { inViewThreshold: 0.5 }],
    ['unknown option', { bogusOption: 1 }],
  ];

  for (const [label, opts, plugins] of badCalls) {
    assert.throws(
      () =>
        root.render(() => {
          useEmblaCarousel(opts, plugins);
          return h('div');
        }, {}),
      /embla-carousel-react/i,
      `expected useEmblaCarousel with ${label} to fail closed`,
    );
  }
});

test('react-day-picker DayPicker supports single, multiple and range selection, month nav, disabled matchers and keyboard nav', async () => {
  const { DayPicker, getDefaultClassNames } = await import('./compat/react-day-picker.js');
  const { root, one, fire } = hostTree();
  const names = getDefaultClassNames();
  assert.equal(names.root, 'rdp-root');
  assert.equal(names.day_button, 'rdp-day_button');

  const dec = new Date(Date.UTC(2026, 11, 1));
  let picked: any;
  const Screen = ({ mode = 'single', month, selected, disabled }: any) =>
    h(DayPicker, {
      mode,
      timeZone: 'UTC',
      month,
      defaultMonth: dec,
      selected,
      disabled,
      onSelect: (val: any) => {
        picked = val;
      },
    });

  // Single selection + month navigation.
  root.render(Screen, { mode: 'single', selected: new Date(Date.UTC(2026, 11, 12)) });
  // Published react-day-picker renders a semantic <table> grid with <thead aria-hidden="true">,
  // <tr class="rdp-weekdays">, <th> weekday headers, <tbody>, <tr> weeks, and <td role="gridcell">.
  const grid = one((p, t) => t === 'table' && p.className === 'rdp-month_grid');
  assert.equal(grid.props.role, 'grid');
  const thead = one((p, t) => t === 'thead');
  assert.equal(thead.props['aria-hidden'], 'true');
  const weekdaysRow = one((p, t) => t === 'tr' && p.className === 'rdp-weekdays');
  assert.ok(weekdaysRow);
  const selectedCell = one((p, t) => t === 'td' && p['data-day'] === '2026-12-12');
  assert.equal(selectedCell.props['aria-selected'], 'true');
  const selectedBtn = one((p, t) => t === 'button' && p['aria-label'] === 'Saturday, December 12th, 2026, selected');
  assert.equal(selectedBtn.props['aria-pressed'], undefined);
  const dec18 = one((p, t) => t === 'button' && p['aria-label'] === 'Friday, December 18th, 2026');
  fire(dec18, 'click');
  assert.equal(picked?.getUTCFullYear(), 2026);
  assert.equal(picked?.getUTCMonth(), 11);
  assert.equal(picked?.getUTCDate(), 18);

  const nextBtn = one((p, t) => t === 'button' && p['aria-label'] === 'Go to the Next Month');
  fire(nextBtn, 'click');
  assert.ok(one((p, t) => t === 'table' && p['aria-label'] === 'January 2027'));

  // Range mode builds { from, to } and marks range_start / range_middle / range_end.
  picked = undefined;
  root.render(Screen, {
    mode: 'range',
    month: dec,
    selected: { from: new Date(Date.UTC(2026, 11, 10)), to: undefined },
  });
  const dec14 = one((p, t) => t === 'button' && p['aria-label'] === 'Monday, December 14th, 2026');
  fire(dec14, 'click');
  assert.equal(picked?.from?.getUTCDate(), 10);
  assert.equal(picked?.to?.getUTCDate(), 14);

  root.render(Screen, {
    mode: 'range',
    month: dec,
    selected: { from: new Date(Date.UTC(2026, 11, 10)), to: new Date(Date.UTC(2026, 11, 14)) },
  });
  assert.equal(one((p) => p['data-day'] === '2026-12-10').props['data-range-start'], 'true');
  assert.equal(one((p) => p['data-day'] === '2026-12-12').props['data-range-middle'], 'true');
  assert.equal(one((p) => p['data-day'] === '2026-12-14').props['data-range-end'], 'true');

  // Disabled matcher blocks selection.
  picked = 'unchanged';
  root.render(Screen, { mode: 'single', month: dec, disabled: { dayOfWeek: [5] } });
  const disabledFri = one((p, t) => t === 'button' && p['aria-label'] === 'Friday, December 18th, 2026');
  assert.equal(disabledFri.props.disabled, true);
  fire(disabledFri, 'click');
  assert.equal(picked, 'unchanged');
});

test('react-day-picker fails closed on unsupported native options', async () => {
  const { DayPicker } = await import('./compat/react-day-picker.js');
  const { root } = hostTree();

  const badProps: Array<[string, Record<string, any>]> = [
    ['mode="custom"', { mode: 'custom' }],
    ['captionLayout="dropdown"', { captionLayout: 'dropdown' }],
    ['showWeekNumber', { showWeekNumber: true }],
    ['animate', { animate: true }],
    ['broadcastCalendar', { broadcastCalendar: true }],
    ['ISOWeek', { ISOWeek: true }],
    ['numerals="arab"', { numerals: 'arab' }],
    ['dir="rtl"', { dir: 'rtl' }],
    ['timeZone="America/New_York"', { timeZone: 'America/New_York' }],
    ['styles', { styles: { root: { color: 'red' } } }],
    ['modifiersStyles', { modifiersStyles: { selected: { color: 'red' } } }],
    ['numberOfMonths=0', { numberOfMonths: 0 }],
    ['weekStartsOn=7', { weekStartsOn: 7 }],
  ];
  for (const [label, props] of badProps) {
    assert.throws(
      () => root.render(() => h(DayPicker as any, props), {}),
      /react-day-picker/i,
      `expected DayPicker with ${label} to fail closed`,
    );
  }
});

test('next-themes ThemeProvider & useTheme provide theme state, sync __bakePageHtml and fail closed on browser-only props', async () => {
  const { ThemeProvider, useTheme } = await import('./compat/next-themes.js');
  const { root } = hostTree();

  const classes = new Set<string>();
  const prevHtml = (globalThis as any).__bakePageHtml;
  (globalThis as any).__bakePageHtml = {
    classList: {
      add: (...c: string[]) => c.forEach((x) => classes.add(x)),
      remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
    },
    style: {},
  };

  try {
    let bare: any;
    root.render(() => {
      bare = useTheme();
      return h('div');
    }, {});
    assert.equal(bare.theme, undefined);

    let ctx: any;
    function Reader() {
      ctx = useTheme();
      return h('div', { 'data-theme': ctx.resolvedTheme });
    }
    root.render(
      () => h(ThemeProvider, { attribute: 'class', defaultTheme: 'light', enableSystem: true }, h(Reader)),
      {},
    );
    assert.equal(ctx.theme, 'light');
    assert.equal(ctx.resolvedTheme, 'light');
    assert.equal(classes.has('light'), true);

    flushSync(() => ctx.setTheme('dark'));
    assert.equal(ctx.theme, 'dark');
    assert.equal(ctx.resolvedTheme, 'dark');
    assert.equal(classes.has('dark'), true);
    assert.equal(classes.has('light'), false);

    // Fail closed on browser-only props.
    for (const [label, props] of [
      ['storageKey', { storageKey: 'my-theme' }],
      ['nonce', { nonce: 'abc' }],
      ['scriptProps', { scriptProps: { id: 'theme-script' } }],
      ['disableTransitionOnChange', { disableTransitionOnChange: true }],
      ['invalid attribute', { attribute: 'id' }],
    ] as Array<[string, Record<string, any>]>) {
      assert.throws(
        () => root.render(() => h(ThemeProvider as any, props, h('div')), {}),
        /next-themes/i,
        `expected ThemeProvider with ${label} to fail closed`,
      );
    }
  } finally {
    if (prevHtml === undefined) delete (globalThis as any).__bakePageHtml;
    else (globalThis as any).__bakePageHtml = prevHtml;
  }
});

test('sonner Toaster & toast show/dismiss variants, stay hidden when empty, support action/promise and fail closed', async () => {
  const { Toaster, toast, useSonner } = await import('./compat/sonner.js');
  const popoverCalls: boolean[] = [];
  const { root, find, one, fire } = hostTree((_id, getNode) => {
    const n = getNode();
    if (n?.type !== 'section') return {};
    return {
      togglePopover: ({ force }: { force: boolean }) => {
        popoverCalls.push(force);
        return force;
      },
    };
  });

  toast.dismiss();
  let hookCount = -1;
  function Count() {
    hookCount = useSonner().toasts.length;
    return null;
  }

  const Screen = () =>
    h(
      React.Fragment,
      null,
      h(Count),
      h(Toaster, {
        theme: 'system',
        style: { '--normal-bg': 'var(--popover)' } as any,
        icons: { success: h('span', { 'data-slot': 'ok-icon' }) },
      }),
    );

  root.render(Screen, {});
  const idleSection = one((_p, t) => t === 'section');
  assert.equal(idleSection.props['aria-label'], 'Notifications alt+T');
  assert.equal(
    find((p) => p['data-sonner-toast'] === '').length,
    0,
    'empty Toaster renders zero visible toast children on first screen',
  );
  assert.equal(idleSection.props.popover, undefined, 'empty Toaster does not open a popover');
  assert.deepEqual(popoverCalls, [], 'no togglePopover call until first toast');
  assert.equal(hookCount, 0);

  let actionRan = false;
  let id: any;
  flushSync(() => {
    id = toast.success('Profile saved', {
      description: 'Updated settings',
      duration: Infinity,
      action: {
        label: 'Undo',
        onClick: () => {
          actionRan = true;
        },
      },
    });
  });
  assert.equal(hookCount, 1);
  assert.deepEqual(popoverCalls, [true]);
  assert.equal(one((p) => p['data-sonner-toast'] === '').props['data-type'], 'success');
  assert.equal(find((p) => p['data-slot'] === 'ok-icon').length, 1);

  fire(
    one((p, t) => t === 'button' && p['data-action'] === ''),
    'click',
  );
  assert.equal(actionRan, true);
  assert.equal(hookCount, 0);
  assert.deepEqual(popoverCalls, [true, false]);

  // Dismiss by id and loading/error/info/warning variants.
  let id2: any;
  let id3: any;
  let id4: any;
  flushSync(() => {
    id2 = toast.error('Failed', { duration: Infinity });
    id3 = toast.warning('Careful', { duration: Infinity });
    id4 = toast.info('Heads up', { duration: Infinity });
  });
  assert.equal(find((p) => p['data-sonner-toast'] === '').length, 3);
  flushSync(() => toast.dismiss(id2));
  assert.equal(find((p) => p['data-sonner-toast'] === '').length, 2);
  flushSync(() => toast.dismiss());
  assert.equal(find((p) => p['data-sonner-toast'] === '').length, 0);
  assert.ok(id !== id3 && id3 !== id4);

  // Fail closed on unsupported options.
  for (const [label, props] of [
    ['theme="neon"', { theme: 'neon' }],
    ['position="middle"', { position: 'middle' }],
    ['dir="rtl"', { dir: 'rtl' }],
    ['visibleToasts=0', { visibleToasts: 0 }],
    ['hotkey', { hotkey: ['altKey', 'KeyT'] }],
    ['swipeDirections', { swipeDirections: ['right'] }],
    ['offset', { offset: 32 }],
    ['mobileOffset', { mobileOffset: 16 }],
    ['non-custom inline style', { style: { color: 'red' } }],
    ['toastOptions.actionButtonStyle', { toastOptions: { actionButtonStyle: { color: 'blue' } } }],
  ] as Array<[string, Record<string, any>]>) {
    assert.throws(
      () => root.render(() => h(Toaster as any, props), {}),
      /sonner/i,
      `expected Toaster with ${label} to fail closed`,
    );
  }
});

test('embla-carousel-react measures viewSize from the track container (negative margin -ml-4 aligns to 0)', async () => {
  const { default: useEmblaCarousel } = await import('./compat/embla-carousel-react.js');
  const slides = [0, 1].map((i) => ({
    id: 200 + i,
    getBoundingClientRect: () => ({
      x: 56 + i * 208,
      y: 0,
      left: 56 + i * 208,
      top: 0,
      width: 208,
      height: 224,
      right: 56 + (i + 1) * 208,
      bottom: 224,
    }),
  }));
  const translations: Array<[number, number]> = [];
  const track = {
    id: 199,
    children: slides,
    getBoundingClientRect: () => ({ x: 56, y: 0, left: 56, top: 0, width: 208, height: 224, right: 264, bottom: 224 }),
    setTransform: (t: any) => translations.push([t._tx, t._ty]),
  };
  const { root } = hostTree((_id, getNode) => {
    const n = getNode();
    if (n?.props?.['data-slot'] !== 'vp') return {};
    return {
      children: [track],
      getBoundingClientRect: () => ({
        x: 72,
        y: 0,
        left: 72,
        top: 0,
        width: 192,
        height: 224,
        right: 264,
        bottom: 224,
      }),
      addEventListener() {},
      removeEventListener() {},
    };
  });

  function Demo() {
    const [ref] = useEmblaCarousel({ axis: 'x' });
    return h('div', { ref, 'data-slot': 'vp' });
  }
  root.render(Demo, {});
  assert.ok(translations.length > 0, 'expected initial translate call');
  assert.deepEqual(translations.at(-1), [0, 0], 'slide 0 with -ml-4 container (208px) must translate by 0, not -8px');
});
