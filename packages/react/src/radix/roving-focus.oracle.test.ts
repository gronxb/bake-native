/*
This oracle owns keyboard roving tabindex navigation and entry focus in
`packages/react/src/radix/roving-focus.js`. It observes `RovingFocusGroup` (`Root`),
`RovingFocusGroupItem` (`Item`), and `createRovingFocusGroupScope` mounted on BakeNative's
`reactRenderer`.

```tsx
<RovingFocusGroup orientation="horizontal" dir="rtl" loop>
  <RovingFocusGroupItem tabStopId="a">A</RovingFocusGroupItem>
  <RovingFocusGroupItem tabStopId="b" focusable={false}>B</RovingFocusGroupItem>
  <RovingFocusGroupItem tabStopId="c" active>C</RovingFocusGroupItem>
</RovingFocusGroup>
// group focus (keyboard) → focuses 'c' (active focusable beats currentTabStopId and first)
// item 'a' keydown ArrowLeft (rtl) → preventDefault() and focuses 'c' (RTL swaps left/right, skips non-focusable 'b')
// item 'c' keydown Shift+Tab → group tabIndex becomes -1 until group blur
```

Roving tabindex combines four fragile interactions. In RTL mode only `ArrowLeft` and `ArrowRight`
flip direction while `ArrowUp` and `ArrowDown` do not; wrong-axis arrows, modified key presses
(`ctrl`/`meta`/`alt`/`shift`), and bubbled child events must leave `defaultPrevented` false and
leave focus untouched. Clicking the group sets an internal click-focus guard so the immediately
following `focus` event does not steal focus onto an item, yet that guard must clear on `focus` so
the next keyboard entry still routes to `[activeItem, currentTabStopId, ...focusableItems]`. And
pressing `Shift+Tab` on an item must drop the group's `tabIndex` to `-1` until the group blurs, so
back-tabbing escapes the group rather than re-entering it.

Two parts govern the contract. Keyboard navigation maps `(key, orientation, dir)` to a focus intent
(`prev`, `next`, `first`, `last`, or `undefined`), skips disabled items and ref handles lacking
`focus()`, wraps when `loop` is true and stops at edges when `loop` is false, and signals tab-out
on `Shift+Tab`. Group/item state tracks the active tab stop (controlled or uncontrolled, with
auto-generated fallback ids and isolated nested scopes), focusable item count across mounts,
updates, and unmounts, forwarded refs, entry focus priority and cancellation via `onEntryFocus`
(`defaultPrevented` getter), render-prop state (`isCurrentTabStop`, `hasTabStop`), and composed
user event handlers.

For every item list, orientation, text direction, loop setting, and keydown sequence,
`RovingFocusGroupItem` sets `defaultPrevented`, moves focus to the exact candidate, and sets group
tab-out state matching `@radix-ui/react-roving-focus` 1.2.1 and WAI-ARIA roving tabindex. For every
group configuration (including `asChild` slot forwarding) and sequence of pointer, focus,
Shift+Tab, blur, and item updates, `RovingFocusGroup` and `RovingFocusGroupItem` maintain the exact
per-step and final group/item `tabIndex`, `data-orientation`, host element tags, forwarded refs,
isolated nested scopes, render-prop flags, `onCurrentTabStopIdChange` callbacks,
controlled/uncontrolled switch warning caller name, entry-focus candidate selection, and user
handler composition matching `@radix-ui/react-roving-focus` 1.2.1.

The independent model simulates the pure state machine directly over item descriptors without
importing production or Radix code. The driver lazily loads `./roving-focus.js` inside its `try`
block so broken module initialization is observed as an error, mounts real trees on BakeNative's
synchronous `reactRenderer`, flushes passive effects with `React.act`, dispatches synthetic events
on host nodes, and records plain data observations at each step.

Limits: runs on BakeNative's native `reactRenderer` with synthetic focus handles (unlike web
`focusFirst`, native does not read `document.activeElement`, so a single-item `loop` group focuses
that item on arrow navigation); `preventScrollOnEntryFocus` is stripped and ignored on native;
`onPointerDown` replaces web `onMouseDown`.
*/
import { createRequire } from 'node:module';
import * as React from 'react';
import fc from 'fast-check';
import { vi } from 'vitest';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { reactRenderer } from '../native-reconciler.js';

vi.mock('@radix-ui/react-collection', () => import('./collection.js'));

const shadcnReq = createRequire(new URL('../../../../examples/react-shadcn/package.json', import.meta.url));
const radixDialogReq = createRequire(shadcnReq.resolve('@radix-ui/react-dialog'));
const { createContextScope } = radixDialogReq('@radix-ui/react-context') as {
  createContextScope: (
    scopeName: string,
    deps?: ReadonlyArray<unknown>,
  ) => [unknown, () => (scope?: Record<string, unknown>) => Record<string, unknown>];
};

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

type Orientation = 'horizontal' | 'vertical' | undefined;
type Dir = 'ltr' | 'rtl' | undefined;
type NavKey =
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'ArrowUp'
  | 'ArrowDown'
  | 'Home'
  | 'End'
  | 'PageUp'
  | 'PageDown'
  | 'Tab'
  | 'Enter';

interface ItemSpec {
  id: string | null; // null exercises useId() fallback
  focusable: boolean;
  active: boolean;
  handleCanFocus: boolean;
}

interface Modifiers {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

interface KeyStep {
  itemIdx: number;
  key: NavKey;
  mods: Modifiers;
  selfTarget: boolean;
}

interface NavHistory {
  orientation: Orientation;
  dir: Dir;
  loop: boolean | undefined; // undefined exercises default loop=false
  items: ItemSpec[];
  steps: KeyStep[];
}

interface NavStepObs {
  defaultPrevented: boolean;
  focusedSlot: number | null;
  groupTabIndex: number;
  userKeyDownCalled: boolean;
}

type LifecycleAction =
  | { op: 'groupPointerDown' }
  | { op: 'groupFocus'; selfTarget: boolean; preventEntry: boolean }
  | { op: 'groupBlur' }
  | { op: 'itemPointerDown'; idx: number }
  | { op: 'itemFocus'; idx: number }
  | { op: 'itemShiftTab'; idx: number }
  | { op: 'setFocusable'; idx: number; focusable: boolean }
  | { op: 'unmountLast' }
  | { op: 'toggleControlled' };

interface LifecycleHistory {
  orientation: Orientation;
  controlled: boolean;
  initialTabStop: string | null;
  nestedScope: boolean;
  useRenderProp: boolean;
  asChild: boolean;
  items: ItemSpec[];
  actions: LifecycleAction[];
}

interface LifecycleStepObs {
  op: LifecycleAction['op'];
  focusedSlot: number | null;
  defaultPrevented: boolean;
  entryEventType: string | null;
  entryDefaultPreventedBefore: boolean | null;
  entryDefaultPreventedAfter: boolean | null;
  userHandlerCalled: boolean;
  groupTabIndex: number;
  itemTabIndices: number[];
  renderFlags: Array<{ isCurrentTabStop: boolean; hasTabStop: boolean }> | null;
}

interface LifecycleSnap {
  groupTag: string;
  itemTags: string[];
  groupTabIndex: number;
  groupOrientation: string | null;
  groupRefAttached: boolean;
  itemRefsAttached: boolean;
  itemTabIndices: number[];
  itemOrientations: Array<string | null>;
  renderFlags: Array<{ isCurrentTabStop: boolean; hasTabStop: boolean }> | null;
  changes: Array<string | null>;
  warnedCaller: boolean;
  stepResults: LifecycleStepObs[];
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

// ---- Lightweight synchronous native host harness ----

interface MockNode {
  id: number;
  type: string;
  props: Record<string, any>;
  events: Map<string, number>;
}

function createHarness(canFocusBySlot: Map<number, boolean>) {
  const nodes = new Map<number, MockNode>();
  const handles = new Map<number, Record<string, unknown>>();
  let focusedSlots: number[] = [];

  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (prop: string) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance(_: unknown, id: number) {
      let handle = handles.get(id);
      if (!handle) {
        const node = nodes.get(id);
        const slot = node?.props?.['data-slot-idx'];
        const allowFocus = typeof slot === 'number' ? (canFocusBySlot.get(slot) ?? true) : true;
        handle = allowFocus
          ? {
              id,
              focus() {
                const cur = nodes.get(id);
                const s = cur?.props?.['data-slot-idx'];
                if (typeof s === 'number') focusedSlots.push(s);
              },
              addEventListener() {},
              removeEventListener() {},
            }
          : {
              id,
              addEventListener() {},
              removeEventListener() {},
            };
        handles.set(id, handle);
      }
      return handle;
    },
    prepareBatch: (_: unknown, batch: { commands: Array<any> }) => ({
      apply() {
        for (const c of batch.commands) {
          if (c.op === 'create') nodes.set(c.id, { id: c.id, type: c.type, props: c.props ?? {}, events: new Map() });
          else if (c.op === 'update' && nodes.has(c.id)) nodes.get(c.id)!.props = c.props ?? {};
          else if (c.op === 'destroy') {
            nodes.delete(c.id);
            handles.delete(c.id);
          } else if (c.op === 'event' && nodes.has(c.id)) {
            if (c.listener) nodes.get(c.id)!.events.set(c.type, c.listener.id);
            else nodes.get(c.id)!.events.delete(c.type);
          }
        }
      },
    }),
  });

  const findGroup = (): MockNode => {
    for (const n of nodes.values()) {
      if (n.props['data-roving-group'] === 'yes') return n;
    }
    throw new Error('group node not found');
  };

  const findItem = (slot: number): MockNode | undefined => {
    for (const n of nodes.values()) {
      if (n.props['data-slot-idx'] === slot) return n;
    }
    return undefined;
  };

  const dispatch = (
    node: MockNode,
    eventType: string,
    extra: Record<string, unknown> = {},
    selfTarget = true,
  ): { defaultPrevented: boolean; focusedSlot: number | null } => {
    const listenerId = node.events.get(eventType);
    if (listenerId == null) throw new Error(`missing ${eventType} listener on ${node.type}`);
    const currentTarget = handles.get(node.id) ?? { id: node.id };
    const target = selfTarget ? currentTarget : { id: -999 };
    let prevented = false;
    focusedSlots = [];
    React.act(() => {
      root.dispatchEvent(listenerId, {
        type: eventType,
        target,
        currentTarget,
        get defaultPrevented() {
          return prevented;
        },
        preventDefault() {
          prevented = true;
        },
        ...extra,
      });
    });
    return {
      defaultPrevented: prevented,
      focusedSlot: focusedSlots.length > 0 ? focusedSlots[focusedSlots.length - 1]! : null,
    };
  };

  const dispose = () => {
    React.act(() => {
      root.dispose();
    });
  };

  return { root, findGroup, findItem, dispatch, dispose };
}

// ============================================================================
// Independent pure model (WAI-ARIA / @radix-ui/react-roving-focus 1.2.1)
// ============================================================================

function modelIntent(key: NavKey, orientation: Orientation, dir: Dir): 'prev' | 'next' | 'first' | 'last' | undefined {
  let effectiveKey: NavKey = key;
  if (dir === 'rtl') {
    if (key === 'ArrowLeft') effectiveKey = 'ArrowRight';
    else if (key === 'ArrowRight') effectiveKey = 'ArrowLeft';
  }
  if (orientation === 'vertical' && (effectiveKey === 'ArrowLeft' || effectiveKey === 'ArrowRight')) return undefined;
  if (orientation === 'horizontal' && (effectiveKey === 'ArrowUp' || effectiveKey === 'ArrowDown')) return undefined;
  switch (effectiveKey) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return 'prev';
    case 'ArrowRight':
    case 'ArrowDown':
      return 'next';
    case 'Home':
    case 'PageUp':
      return 'first';
    case 'End':
    case 'PageDown':
      return 'last';
    default:
      return undefined;
  }
}

function modelPickFocusable(slots: number[], items: ItemSpec[]): number | null {
  for (const s of slots) {
    if (items[s]?.handleCanFocus) return s;
  }
  return null;
}

function modelNav(h: NavHistory): NavStepObs[] {
  const focusableSlots = h.items.map((it, i) => (it.focusable ? i : -1)).filter((i) => i >= 0);
  const loop = h.loop ?? false;
  let isTabbingBackOut = false;
  const out: NavStepObs[] = [];

  for (const step of h.steps) {
    const slot = step.itemIdx % h.items.length;
    if (step.key === 'Tab' && step.mods.shiftKey) {
      isTabbingBackOut = true;
      out.push({
        defaultPrevented: false,
        focusedSlot: null,
        groupTabIndex: isTabbingBackOut || focusableSlots.length === 0 ? -1 : 0,
        userKeyDownCalled: true,
      });
      continue;
    }
    if (!step.selfTarget) {
      out.push({
        defaultPrevented: false,
        focusedSlot: null,
        groupTabIndex: isTabbingBackOut || focusableSlots.length === 0 ? -1 : 0,
        userKeyDownCalled: true,
      });
      continue;
    }
    const intent = modelIntent(step.key, h.orientation, h.dir);
    const hasMod = step.mods.metaKey || step.mods.ctrlKey || step.mods.altKey || step.mods.shiftKey;
    if (intent === undefined || hasMod) {
      out.push({
        defaultPrevented: false,
        focusedSlot: null,
        groupTabIndex: isTabbingBackOut || focusableSlots.length === 0 ? -1 : 0,
        userKeyDownCalled: true,
      });
      continue;
    }

    let ordered: number[];
    if (intent === 'first') {
      ordered = [...focusableSlots];
    } else if (intent === 'last') {
      ordered = [...focusableSlots].reverse();
    } else {
      const seq = intent === 'prev' ? [...focusableSlots].reverse() : [...focusableSlots];
      const pos = seq.indexOf(slot);
      if (loop) {
        ordered = seq.length === 0 ? [] : seq.map((_, i) => seq[(pos + 1 + i) % seq.length]!);
      } else {
        ordered = seq.slice(pos + 1);
      }
    }

    out.push({
      defaultPrevented: true,
      focusedSlot: modelPickFocusable(ordered, h.items),
      groupTabIndex: isTabbingBackOut || focusableSlots.length === 0 ? -1 : 0,
      userKeyDownCalled: true,
    });
  }

  return out;
}

function modelLifecycle(h: LifecycleHistory): LifecycleSnap {
  const items = h.items.map((it, i) => ({
    ...it,
    resolvedId: it.id ?? `__auto_${i}`,
    mounted: true,
  }));
  let controlled = h.controlled;
  let uncontrolledVal: string | null = h.controlled ? null : h.initialTabStop;
  let prevUncontrolledVal: string | null = uncontrolledVal;
  let isTabbingBackOut = false;
  let isClickFocus = false;
  let warnedCaller = false;
  const changes: Array<string | null> = [];
  const stepResults: LifecycleSnap['stepResults'] = [];

  const currentVal = () => (controlled ? h.initialTabStop : uncontrolledVal);

  const stepStateSnap = () => {
    const curMounted = items.filter((it) => it.mounted);
    const focusableCount = curMounted.filter((it) => it.focusable).length;
    const activeTabStop = currentVal();
    return {
      groupTabIndex: isTabbingBackOut || focusableCount === 0 ? -1 : 0,
      itemTabIndices: curMounted.map((it) => (activeTabStop === it.resolvedId ? 0 : -1)),
      renderFlags: h.useRenderProp
        ? curMounted.map((it) => ({
            isCurrentTabStop: activeTabStop === it.resolvedId,
            hasTabStop: activeTabStop != null,
          }))
        : null,
    };
  };

  const setTabStop = (nextId: string) => {
    if (controlled) {
      if (nextId !== h.initialTabStop) changes.push(nextId);
    } else {
      uncontrolledVal = nextId;
      if (prevUncontrolledVal !== uncontrolledVal) {
        prevUncontrolledVal = uncontrolledVal;
        changes.push(uncontrolledVal);
      }
    }
  };

  for (const act of h.actions) {
    const mounted = items.map((it, slot) => ({ it, slot })).filter((e) => e.it.mounted);
    switch (act.op) {
      case 'groupPointerDown':
        isClickFocus = true;
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: true,
          ...stepStateSnap(),
        });
        break;
      case 'groupFocus': {
        const isKeyboardFocus = !isClickFocus;
        let focusedSlot: number | null = null;
        let entryEventType: string | null = null;
        let entryBefore: boolean | null = null;
        let entryAfter: boolean | null = null;
        if (act.selfTarget && isKeyboardFocus && !isTabbingBackOut) {
          entryEventType = 'rovingFocusGroup.onEntryFocus';
          entryBefore = false;
          entryAfter = act.preventEntry;
          if (!act.preventEntry) {
            const focusable = mounted.filter((e) => e.it.focusable);
            const activeEntry = focusable.find((e) => e.it.active);
            const currentEntry = focusable.find((e) => e.it.resolvedId === currentVal());
            const candidates: number[] = [];
            if (activeEntry) candidates.push(activeEntry.slot);
            if (currentEntry) candidates.push(currentEntry.slot);
            for (const e of focusable) candidates.push(e.slot);
            for (const s of candidates) {
              if (items[s]!.handleCanFocus) {
                focusedSlot = s;
                break;
              }
            }
          }
        }
        isClickFocus = false;
        stepResults.push({
          op: act.op,
          focusedSlot,
          defaultPrevented: false,
          entryEventType,
          entryDefaultPreventedBefore: entryBefore,
          entryDefaultPreventedAfter: entryAfter,
          userHandlerCalled: true,
          ...stepStateSnap(),
        });
        break;
      }
      case 'groupBlur':
        isTabbingBackOut = false;
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: true,
          ...stepStateSnap(),
        });
        break;
      case 'itemPointerDown': {
        if (mounted.length === 0) break;
        const entry = mounted[act.idx % mounted.length]!;
        if (!entry.it.focusable) {
          stepResults.push({
            op: act.op,
            focusedSlot: null,
            defaultPrevented: true,
            entryEventType: null,
            entryDefaultPreventedBefore: null,
            entryDefaultPreventedAfter: null,
            userHandlerCalled: true,
            ...stepStateSnap(),
          });
        } else {
          setTabStop(entry.it.resolvedId);
          stepResults.push({
            op: act.op,
            focusedSlot: null,
            defaultPrevented: false,
            entryEventType: null,
            entryDefaultPreventedBefore: null,
            entryDefaultPreventedAfter: null,
            userHandlerCalled: true,
            ...stepStateSnap(),
          });
        }
        break;
      }
      case 'itemFocus': {
        if (mounted.length === 0) break;
        const entry = mounted[act.idx % mounted.length]!;
        setTabStop(entry.it.resolvedId);
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: true,
          ...stepStateSnap(),
        });
        break;
      }
      case 'itemShiftTab': {
        if (mounted.length === 0) break;
        isTabbingBackOut = true;
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: true,
          ...stepStateSnap(),
        });
        break;
      }
      case 'setFocusable': {
        if (mounted.length === 0) break;
        const entry = mounted[act.idx % mounted.length]!;
        entry.it.focusable = act.focusable;
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: false,
          ...stepStateSnap(),
        });
        break;
      }
      case 'unmountLast': {
        if (mounted.length > 0) {
          mounted[mounted.length - 1]!.it.mounted = false;
        }
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: false,
          ...stepStateSnap(),
        });
        break;
      }
      case 'toggleControlled': {
        controlled = !controlled;
        warnedCaller = true;
        stepResults.push({
          op: act.op,
          focusedSlot: null,
          defaultPrevented: false,
          entryEventType: null,
          entryDefaultPreventedBefore: null,
          entryDefaultPreventedAfter: null,
          userHandlerCalled: false,
          ...stepStateSnap(),
        });
        break;
      }
    }
  }

  const finalMounted = items.filter((it) => it.mounted);
  const finalState = stepStateSnap();
  return {
    groupTag: h.asChild ? 'section' : 'div',
    itemTags: finalMounted.map(() => (h.asChild ? 'button' : 'span')),
    groupTabIndex: finalState.groupTabIndex,
    groupOrientation: h.orientation ?? null,
    groupRefAttached: true,
    itemRefsAttached: true,
    itemTabIndices: finalState.itemTabIndices,
    itemOrientations: finalMounted.map(() => h.orientation ?? null),
    renderFlags: finalState.renderFlags,
    changes: changes.map((c) => (c?.startsWith('__auto_') ? '__auto__' : c)),
    warnedCaller,
    stepResults,
  };
}

// ---- Invertible arbitraries ----

const orientationArb = fc.constantFrom<Orientation>(undefined, 'horizontal', 'vertical');
const dirArb = fc.constantFrom<Dir>(undefined, 'ltr', 'rtl');
const navKeyArb = fc.constantFrom<NavKey>(
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Tab',
  'Enter',
);

const itemSpecArb: fc.Arbitrary<ItemSpec> = fc.record({
  id: fc.constantFrom<string | null>('a', 'b', 'c', 'd', null),
  focusable: fc.boolean(),
  active: fc.boolean(),
  handleCanFocus: fc.boolean(),
});

const modsArb: fc.Arbitrary<Modifiers> = fc.record({
  shiftKey: fc.boolean(),
  ctrlKey: fc.boolean(),
  metaKey: fc.boolean(),
  altKey: fc.boolean(),
});

const keyStepArb: fc.Arbitrary<KeyStep> = fc.record({
  itemIdx: fc.integer({ min: 0, max: 5 }),
  key: navKeyArb,
  mods: modsArb,
  selfTarget: fc.boolean(),
});

const navArb: fc.Arbitrary<NavHistory> = fc.record({
  orientation: orientationArb,
  dir: dirArb,
  loop: fc.constantFrom<boolean | undefined>(undefined, false, true),
  items: fc.array(itemSpecArb, { minLength: 1, maxLength: 5 }),
  steps: fc.array(keyStepArb, { minLength: 1, maxLength: 5 }),
});

const lifecycleActionArb: fc.Arbitrary<LifecycleAction> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant<'groupPointerDown'>('groupPointerDown') }) as fc.Arbitrary<LifecycleAction>,
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant<'groupFocus'>('groupFocus'),
      selfTarget: fc.boolean(),
      preventEntry: fc.boolean(),
    }) as fc.Arbitrary<LifecycleAction>,
  },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'groupBlur'>('groupBlur') }) as fc.Arbitrary<LifecycleAction> },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant<'itemPointerDown'>('itemPointerDown'),
      idx: fc.integer({ min: 0, max: 4 }),
    }) as fc.Arbitrary<LifecycleAction>,
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant<'itemFocus'>('itemFocus'),
      idx: fc.integer({ min: 0, max: 4 }),
    }) as fc.Arbitrary<LifecycleAction>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'itemShiftTab'>('itemShiftTab'),
      idx: fc.integer({ min: 0, max: 4 }),
    }) as fc.Arbitrary<LifecycleAction>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'setFocusable'>('setFocusable'),
      idx: fc.integer({ min: 0, max: 4 }),
      focusable: fc.boolean(),
    }) as fc.Arbitrary<LifecycleAction>,
  },
  {
    weight: 1,
    arbitrary: fc.record({ op: fc.constant<'unmountLast'>('unmountLast') }) as fc.Arbitrary<LifecycleAction>,
  },
  {
    weight: 1,
    arbitrary: fc.record({ op: fc.constant<'toggleControlled'>('toggleControlled') }) as fc.Arbitrary<LifecycleAction>,
  },
);

const lifecycleArb: fc.Arbitrary<LifecycleHistory> = fc.record({
  orientation: orientationArb,
  controlled: fc.boolean(),
  initialTabStop: fc.constantFrom<string | null>(null, 'a', 'b', 'c'),
  nestedScope: fc.boolean(),
  useRenderProp: fc.boolean(),
  asChild: fc.boolean(),
  items: fc.array(itemSpecArb, { minLength: 1, maxLength: 4 }),
  actions: fc.array(lifecycleActionArb, { minLength: 1, maxLength: 6 }),
});

const noMods: Modifiers = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };

// ============================================================================
// Law 1: Keyboard roving tabindex navigation
// ============================================================================

const NAV_STATES = [
  'horizontal-next-prev',
  'vertical-next-prev',
  'rtl-swaps-horizontal-arrows',
  'wrong-axis-ignored',
  'loop-wraps-both-ends',
  'no-loop-clamps-at-ends',
  'home-end-pageup-pagedown',
  'modifiers-suppressed',
  'bubbled-target-ignored',
  'shift-tab-sets-backout',
  'skips-non-focusable-and-no-focus-handle',
] as const;

function navReached(h: NavHistory, _trace: ReadonlyArray<Observation>, e: NavStepObs[]): string[] {
  const out: string[] = [];
  const focusableSlots = h.items.map((it, i) => (it.focusable ? i : -1)).filter((i) => i >= 0);
  const loop = h.loop ?? false;

  h.steps.forEach((st, i) => {
    const obs = e[i]!;
    const slot = st.itemIdx % h.items.length;
    if (st.key === 'Tab' && st.mods.shiftKey) out.push('shift-tab-sets-backout');
    if (!st.selfTarget) out.push('bubbled-target-ignored');
    if (st.mods.ctrlKey || st.mods.metaKey || st.mods.altKey || (st.mods.shiftKey && st.key !== 'Tab')) {
      out.push('modifiers-suppressed');
    }
    if (h.orientation === 'horizontal' && (st.key === 'ArrowUp' || st.key === 'ArrowDown')) {
      out.push('wrong-axis-ignored');
    }
    if (h.orientation === 'vertical' && (st.key === 'ArrowLeft' || st.key === 'ArrowRight')) {
      out.push('wrong-axis-ignored');
    }
    if (obs.defaultPrevented && obs.focusedSlot !== null) {
      if (h.orientation === 'horizontal' && (st.key === 'ArrowLeft' || st.key === 'ArrowRight')) {
        out.push('horizontal-next-prev');
      }
      if (h.orientation === 'vertical' && (st.key === 'ArrowUp' || st.key === 'ArrowDown')) {
        out.push('vertical-next-prev');
      }
      if (h.dir === 'rtl' && (st.key === 'ArrowLeft' || st.key === 'ArrowRight')) {
        out.push('rtl-swaps-horizontal-arrows');
      }
      if (st.key === 'Home' || st.key === 'End' || st.key === 'PageUp' || st.key === 'PageDown') {
        out.push('home-end-pageup-pagedown');
      }
      if (
        loop &&
        focusableSlots.length >= 2 &&
        ((slot === focusableSlots[focusableSlots.length - 1] && obs.focusedSlot === focusableSlots[0]) ||
          (slot === focusableSlots[0] && obs.focusedSlot === focusableSlots[focusableSlots.length - 1]))
      ) {
        out.push('loop-wraps-both-ends');
      }
      if (h.items.some((it) => !it.focusable) && h.items.some((it) => it.focusable && !it.handleCanFocus)) {
        out.push('skips-non-focusable-and-no-focus-handle');
      }
    }
    if (!loop && obs.defaultPrevented && obs.focusedSlot === null && focusableSlots.length >= 2) {
      out.push('no-loop-clamps-at-ends');
    }
  });
  return out;
}

const navConstructed = [
  {
    name: 'horizontal LTR arrows move next/prev and clamp at edges when loop is omitted',
    enters: ['horizontal-next-prev', 'no-loop-clamps-at-ends', 'wrong-axis-ignored'],
    build: (): NavHistory => ({
      orientation: 'horizontal',
      dir: 'ltr',
      loop: undefined,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
        { id: 'c', focusable: true, active: false, handleCanFocus: true },
      ],
      steps: [
        { itemIdx: 0, key: 'ArrowRight', mods: noMods, selfTarget: true },
        { itemIdx: 2, key: 'ArrowRight', mods: noMods, selfTarget: true },
        { itemIdx: 0, key: 'ArrowLeft', mods: noMods, selfTarget: true },
        { itemIdx: 1, key: 'ArrowDown', mods: noMods, selfTarget: true },
        { itemIdx: 1, key: 'ArrowUp', mods: noMods, selfTarget: true },
      ],
    }),
  },
  {
    name: 'RTL horizontal loop swaps ArrowLeft/ArrowRight and wraps at both ends',
    enters: ['horizontal-next-prev', 'rtl-swaps-horizontal-arrows', 'loop-wraps-both-ends'],
    build: (): NavHistory => ({
      orientation: 'horizontal',
      dir: 'rtl',
      loop: true,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
        { id: 'c', focusable: true, active: false, handleCanFocus: true },
      ],
      steps: [
        { itemIdx: 2, key: 'ArrowLeft', mods: noMods, selfTarget: true },
        { itemIdx: 0, key: 'ArrowRight', mods: noMods, selfTarget: true },
        { itemIdx: 1, key: 'ArrowLeft', mods: noMods, selfTarget: true },
      ],
    }),
  },
  {
    name: 'vertical orientation handles ArrowUp/ArrowDown, ignores horizontal arrows, and handles Home/End/PageUp/PageDown',
    enters: ['vertical-next-prev', 'wrong-axis-ignored', 'home-end-pageup-pagedown'],
    build: (): NavHistory => ({
      orientation: 'vertical',
      dir: 'ltr',
      loop: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
        { id: 'c', focusable: true, active: false, handleCanFocus: true },
      ],
      steps: [
        { itemIdx: 0, key: 'ArrowDown', mods: noMods, selfTarget: true },
        { itemIdx: 2, key: 'ArrowUp', mods: noMods, selfTarget: true },
        { itemIdx: 1, key: 'ArrowLeft', mods: noMods, selfTarget: true },
        { itemIdx: 0, key: 'End', mods: noMods, selfTarget: true },
        { itemIdx: 2, key: 'PageUp', mods: noMods, selfTarget: true },
      ],
    }),
  },
  {
    name: 'modifier keys and bubbled child targets leave defaultPrevented false and focus unchanged',
    enters: ['modifiers-suppressed', 'bubbled-target-ignored'],
    build: (): NavHistory => ({
      orientation: undefined,
      dir: undefined,
      loop: true,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      steps: [
        { itemIdx: 0, key: 'ArrowRight', mods: { ...noMods, ctrlKey: true }, selfTarget: true },
        { itemIdx: 0, key: 'ArrowRight', mods: { ...noMods, metaKey: true }, selfTarget: true },
        { itemIdx: 0, key: 'ArrowRight', mods: { ...noMods, altKey: true }, selfTarget: true },
        { itemIdx: 0, key: 'ArrowRight', mods: { ...noMods, shiftKey: true }, selfTarget: true },
        { itemIdx: 0, key: 'ArrowRight', mods: noMods, selfTarget: false },
      ],
    }),
  },
  {
    name: 'Shift+Tab marks group as tabbing back out while plain Tab and Enter do not',
    enters: ['shift-tab-sets-backout', 'home-end-pageup-pagedown'],
    build: (): NavHistory => ({
      orientation: undefined,
      dir: 'ltr',
      loop: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      steps: [
        { itemIdx: 0, key: 'PageDown', mods: noMods, selfTarget: true },
        { itemIdx: 1, key: 'Home', mods: noMods, selfTarget: true },
        { itemIdx: 0, key: 'Tab', mods: noMods, selfTarget: true },
        { itemIdx: 0, key: 'Enter', mods: noMods, selfTarget: true },
        { itemIdx: 0, key: 'Tab', mods: { ...noMods, shiftKey: true }, selfTarget: true },
      ],
    }),
  },
  {
    name: 'skips non-focusable items and handles without a focus method',
    enters: ['skips-non-focusable-and-no-focus-handle', 'horizontal-next-prev'],
    build: (): NavHistory => ({
      orientation: 'horizontal',
      dir: 'ltr',
      loop: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: false, active: false, handleCanFocus: true },
        { id: 'c', focusable: true, active: false, handleCanFocus: false },
        { id: 'd', focusable: true, active: false, handleCanFocus: true },
      ],
      steps: [{ itemIdx: 0, key: 'ArrowRight', mods: noMods, selfTarget: true }],
    }),
  },
];

oracleProperty<NavHistory, NavStepObs[]>({
  id: 'radix-roving-focus-keyboard-navigation',
  owns: ['packages/react/src/radix/roving-focus.js'],
  law: {
    statement:
      'For every item list, orientation, dir, loop setting, and keydown sequence, RovingFocusGroupItem prevents default, focuses the exact next focusable candidate, ignores wrong-axis/modified/bubbled events, and marks group tab-out on Shift+Tab.',
    authority:
      '@radix-ui/react-roving-focus 1.2.1 (getDirectionAwareKey, getFocusIntent, wrapArray, RovingFocusGroupItem.onKeyDown) & WAI-ARIA Authoring Practices Guide (Roving tabindex).',
    limits:
      'Runs on BakeNative reactRenderer with synthetic focus handles (no document.activeElement check in focusFirst); preventScrollOnEntryFocus is stripped and ignored on native.',
  },
  histories: {
    arbitrary: navArb,
    states: [...NAV_STATES],
    runs: 35,
    fixedSeeds: [20261210],
    constructed: navConstructed,
  },
  model: modelNav,
  reached: navReached,
  async driver(h, observe) {
    const canFocusBySlot = new Map<number, boolean>(h.items.map((it, i) => [i, it.handleCanFocus]));
    const harness = createHarness(canFocusBySlot);
    try {
      const { RovingFocusGroup, RovingFocusGroupItem } = await import('./roving-focus.js');
      let userKeyDownCount = 0;
      const Screen = () =>
        React.createElement(
          RovingFocusGroup,
          {
            'data-roving-group': 'yes',
            orientation: h.orientation,
            dir: h.dir,
            ...(h.loop !== undefined ? { loop: h.loop } : {}),
          },
          h.items.map((it, i) =>
            React.createElement(
              RovingFocusGroupItem,
              {
                key: i,
                'data-slot-idx': i,
                ...(it.id !== null ? { tabStopId: it.id } : {}),
                ...(it.focusable === false ? { focusable: false } : {}),
                ...(it.active ? { active: true } : {}),
                onKeyDown: () => {
                  userKeyDownCount++;
                },
              },
              `item-${i}`,
            ),
          ),
        );

      React.act(() => {
        harness.root.render(Screen, {});
      });

      const obs: NavStepObs[] = [];
      for (const st of h.steps) {
        const slot = st.itemIdx % h.items.length;
        const itemNode = harness.findItem(slot);
        if (!itemNode) throw new Error(`missing item slot ${slot}`);
        const beforeCount = userKeyDownCount;
        const res = harness.dispatch(
          itemNode,
          'keydown',
          {
            key: st.key,
            shiftKey: st.mods.shiftKey,
            ctrlKey: st.mods.ctrlKey,
            metaKey: st.mods.metaKey,
            altKey: st.mods.altKey,
          },
          st.selfTarget,
        );
        obs.push({
          defaultPrevented: res.defaultPrevented,
          focusedSlot: res.focusedSlot,
          groupTabIndex: harness.findGroup().props.tabIndex,
          userKeyDownCalled: userKeyDownCount === beforeCount + 1,
        });
      }
      observe('steps', obs);
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    } finally {
      harness.dispose();
    }
  },
  check(_h, obs, expected) {
    return (
      differs('error', 'radix-roving-focus-keyboard-navigation', valueAt(obs, 'error'), undefined, 'driver threw') ??
      differs('steps', 'radix-roving-focus-keyboard-navigation', valueAt(obs, 'steps'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'fails to reverse ArrowLeft/ArrowRight in RTL mode',
      law: 'radix-roving-focus-keyboard-navigation',
      history: { constructed: 'RTL horizontal loop swaps ArrowLeft/ArrowRight and wraps at both ends' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: NavStepObs[]) =>
          steps.map((s, idx) => (idx === 0 ? { ...s, focusedSlot: 1 } : s)),
        ),
    },
    {
      name: 'still calls preventDefault on modified ArrowRight',
      law: 'radix-roving-focus-keyboard-navigation',
      history: {
        constructed: 'modifier keys and bubbled child targets leave defaultPrevented false and focus unchanged',
      },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: NavStepObs[]) =>
          steps.map((s, idx) => (idx === 0 ? { ...s, defaultPrevented: true } : s)),
        ),
    },
  ],
});

// ============================================================================
// Law 2: Entry focus priority, roving tabIndex, scopes, refs, and lifecycle
// ============================================================================

const LIFECYCLE_STATES = [
  'entry-focus-prefers-active',
  'entry-focus-prefers-current-over-first',
  'entry-focus-falls-back-to-first',
  'entry-focus-prevented',
  'click-focus-skips-entry-then-resets',
  'shift-tab-blocks-entry-until-blur',
  'disabled-pointerdown-prevented',
  'zero-focusable-items-tabindex-neg1',
  'nested-scoped-groups-isolated',
  'render-prop-and-auto-id',
  'controlled-switch-warns-caller',
  'as-child-slot-forwarding',
] as const;

function lifecycleReached(h: LifecycleHistory, _trace: ReadonlyArray<Observation>, e: LifecycleSnap): string[] {
  const out: string[] = [];
  if (h.asChild && e.groupTag === 'section' && e.itemTags.every((t) => t === 'button')) {
    out.push('as-child-slot-forwarding');
  }
  if (h.nestedScope && h.actions.some((a) => a.op === 'groupFocus' && a.selfTarget && !a.preventEntry)) {
    out.push('nested-scoped-groups-isolated');
  }
  if (h.useRenderProp && h.items.some((it) => it.id === null)) out.push('render-prop-and-auto-id');
  if (e.warnedCaller) out.push('controlled-switch-warns-caller');
  if (e.groupTabIndex === -1 && h.actions.some((a) => a.op === 'setFocusable' || a.op === 'unmountLast')) {
    const anyLeft = h.items.some((it) => it.focusable);
    if (!anyLeft || h.actions.some((a) => (a.op === 'setFocusable' && !a.focusable) || a.op === 'unmountLast')) {
      out.push('zero-focusable-items-tabindex-neg1');
    }
  }
  for (let i = 0; i < h.actions.length; i++) {
    const act = h.actions[i]!;
    const res = e.stepResults[i];
    if (!res) continue;
    if (act.op === 'itemPointerDown' && res.defaultPrevented) out.push('disabled-pointerdown-prevented');
    if (act.op === 'groupFocus' && act.preventEntry && res.entryEventType !== null && res.focusedSlot === null) {
      out.push('entry-focus-prevented');
    }
    if (act.op === 'groupFocus' && res.focusedSlot !== null) {
      const target = h.items[res.focusedSlot]!;
      if (target.active) out.push('entry-focus-prefers-active');
      else if (h.initialTabStop !== null && target.id === h.initialTabStop && res.focusedSlot > 0) {
        out.push('entry-focus-prefers-current-over-first');
      } else if (!h.items.some((it) => it.focusable && it.active) && h.initialTabStop === null) {
        out.push('entry-focus-falls-back-to-first');
      }
    }
    if (
      act.op === 'groupPointerDown' &&
      h.actions[i + 1]?.op === 'groupFocus' &&
      e.stepResults[i + 1]?.focusedSlot === null &&
      h.actions[i + 2]?.op === 'groupFocus' &&
      e.stepResults[i + 2]?.focusedSlot !== null
    ) {
      out.push('click-focus-skips-entry-then-resets');
    }
    if (
      act.op === 'itemShiftTab' &&
      h.actions[i + 1]?.op === 'groupFocus' &&
      e.stepResults[i + 1]?.focusedSlot === null &&
      h.actions[i + 2]?.op === 'groupBlur' &&
      h.actions[i + 3]?.op === 'groupFocus' &&
      e.stepResults[i + 3]?.focusedSlot !== null
    ) {
      out.push('shift-tab-blocks-entry-until-blur');
    }
  }
  return out;
}

const lifecycleConstructed = [
  {
    name: 'entry focus prefers active focusable item over currentTabStopId and first item',
    enters: ['entry-focus-prefers-active'],
    build: (): LifecycleHistory => ({
      orientation: 'horizontal',
      controlled: false,
      initialTabStop: 'b',
      nestedScope: false,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
        { id: 'c', focusable: true, active: true, handleCanFocus: true },
      ],
      actions: [
        { op: 'groupFocus', selfTarget: false, preventEntry: false },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
      ],
    }),
  },
  {
    name: 'entry focus prefers currentTabStopId when no focusable active item exists',
    enters: ['entry-focus-prefers-current-over-first'],
    build: (): LifecycleHistory => ({
      orientation: 'vertical',
      controlled: false,
      initialTabStop: 'b',
      nestedScope: false,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
        { id: 'c', focusable: false, active: true, handleCanFocus: true },
      ],
      actions: [{ op: 'groupFocus', selfTarget: true, preventEntry: false }],
    }),
  },
  {
    name: 'entry focus falls back to first focusable item and respects onEntryFocus preventDefault',
    enters: ['entry-focus-falls-back-to-first', 'entry-focus-prevented'],
    build: (): LifecycleHistory => ({
      orientation: undefined,
      controlled: false,
      initialTabStop: null,
      nestedScope: false,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: false, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [
        { op: 'groupFocus', selfTarget: true, preventEntry: true },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
      ],
    }),
  },
  {
    name: 'group pointerDown suppresses the immediate focus entry and resets for the next keyboard focus',
    enters: ['click-focus-skips-entry-then-resets', 'disabled-pointerdown-prevented'],
    build: (): LifecycleHistory => ({
      orientation: 'horizontal',
      controlled: false,
      initialTabStop: null,
      nestedScope: false,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: false, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [
        { op: 'groupPointerDown' },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
        { op: 'itemPointerDown', idx: 0 },
        { op: 'itemPointerDown', idx: 1 },
      ],
    }),
  },
  {
    name: 'Shift+Tab blocks entry focus until group blur resets isTabbingBackOut',
    enters: ['shift-tab-blocks-entry-until-blur'],
    build: (): LifecycleHistory => ({
      orientation: 'horizontal',
      controlled: false,
      initialTabStop: 'a',
      nestedScope: false,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [
        { op: 'itemShiftTab', idx: 0 },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
        { op: 'groupBlur' },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
      ],
    }),
  },
  {
    name: 'disabling or unmounting the last focusable item drops group tabIndex to -1',
    enters: ['zero-focusable-items-tabindex-neg1'],
    build: (): LifecycleHistory => ({
      orientation: 'horizontal',
      controlled: false,
      initialTabStop: 'a',
      nestedScope: false,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [{ op: 'setFocusable', idx: 0, focusable: false }, { op: 'unmountLast' }],
    }),
  },
  {
    name: 'nested custom-scoped group isolates its collection and tabStop from an outer group',
    enters: ['nested-scoped-groups-isolated', 'controlled-switch-warns-caller'],
    build: (): LifecycleHistory => ({
      orientation: 'vertical',
      controlled: true,
      initialTabStop: 'a',
      nestedScope: true,
      useRenderProp: false,
      asChild: false,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
        { op: 'itemFocus', idx: 1 },
        { op: 'toggleControlled' },
      ],
    }),
  },
  {
    name: 'render-prop children and omitted tabStopId useId fallback track hasTabStop and isCurrentTabStop',
    enters: ['render-prop-and-auto-id'],
    build: (): LifecycleHistory => ({
      orientation: 'horizontal',
      controlled: false,
      initialTabStop: null,
      nestedScope: false,
      useRenderProp: true,
      asChild: false,
      items: [
        { id: null, focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [
        { op: 'itemFocus', idx: 0 },
        { op: 'itemFocus', idx: 1 },
      ],
    }),
  },
  {
    name: 'asChild forwards refs, tabIndex, handlers, and entry focus onto slotted section and button elements',
    enters: ['as-child-slot-forwarding', 'shift-tab-blocks-entry-until-blur'],
    build: (): LifecycleHistory => ({
      orientation: 'horizontal',
      controlled: false,
      initialTabStop: 'b',
      nestedScope: false,
      useRenderProp: true,
      asChild: true,
      items: [
        { id: 'a', focusable: true, active: false, handleCanFocus: true },
        { id: 'b', focusable: true, active: false, handleCanFocus: true },
      ],
      actions: [
        { op: 'itemShiftTab', idx: 0 },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
        { op: 'groupBlur' },
        { op: 'groupFocus', selfTarget: true, preventEntry: false },
        { op: 'itemFocus', idx: 0 },
      ],
    }),
  },
];

oracleProperty<LifecycleHistory, LifecycleSnap>({
  id: 'radix-roving-focus-entry-and-tabstop',
  owns: ['packages/react/src/radix/roving-focus.js'],
  law: {
    statement:
      'For every group configuration (including asChild slot forwarding) and sequence of pointer, focus, Shift+Tab, blur, and item updates, RovingFocusGroup and RovingFocusGroupItem maintain exact per-step and final group/item tabIndex, host tags, data-orientation, forwarded refs, isolated nested scopes, render-prop flags, onCurrentTabStopIdChange callbacks, caller warning identity, and entry-focus selection.',
    authority:
      '@radix-ui/react-roving-focus 1.2.1 (RovingFocusGroupImpl, RovingFocusGroupItem, createRovingFocusGroupScope) & WAI-ARIA Authoring Practices Guide (Roving tabindex).',
    limits: 'Passive effects are flushed synchronously via React.act(); native onPointerDown replaces web onMouseDown.',
  },
  histories: {
    arbitrary: lifecycleArb,
    states: [...LIFECYCLE_STATES],
    runs: 35,
    fixedSeeds: [20261210],
    constructed: lifecycleConstructed,
  },
  model: modelLifecycle,
  reached: lifecycleReached,
  async driver(h, observe) {
    const canFocusBySlot = new Map<number, boolean>(h.items.map((it, i) => [i, it.handleCanFocus]));
    canFocusBySlot.set(998, true); // outer default-scoped decoy item
    canFocusBySlot.set(999, true); // sibling custom-scoped decoy item
    const harness = createHarness(canFocusBySlot);
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };
    try {
      const { Root, Item, createRovingFocusGroupScope } = await import('./roving-focus.js');
      // Build a parent scope composing RovingFocusGroupScope so nested groups are genuinely isolated.
      const [, createInnerHostScope] = createContextScope('InnerHost', [createRovingFocusGroupScope]);
      const useInnerRovingScope = createRovingFocusGroupScope();
      const useInnerHostScope = createInnerHostScope();

      const explicitIds = new Set(h.items.map((it) => it.id).filter((id): id is string => id !== null));
      const changes: Array<string | null> = [];
      let userHandlerCount = 0;
      let preventNextEntry = false;
      let lastEntryEventType: string | null = null;
      let lastEntryBefore: boolean | null = null;
      let lastEntryAfter: boolean | null = null;
      const latestRenderFlags = new Map<number, { isCurrentTabStop: boolean; hasTabStop: boolean }>();
      const groupRef: { current: { id?: number } | null } = { current: null };
      const itemRefs = new Map<number, { current: { id?: number } | null }>();
      for (let i = 0; i < h.items.length; i++) itemRefs.set(i, { current: null });

      const state = {
        controlled: h.controlled,
        items: h.items.map((it, slot) => ({ ...it, slot, mounted: true })),
      };

      const InnerGroup = ({
        items,
        controlled,
        __scopeInnerHost,
      }: {
        items: typeof state.items;
        controlled: boolean;
        __scopeInnerHost?: Record<string, unknown>;
      }) => {
        const scopeProps = h.nestedScope ? useInnerRovingScope(__scopeInnerHost) : {};
        const itemElements = items
          .filter((it) => it.mounted)
          .map((it) => {
            const label = `item-${it.slot}`;
            const makeContent = () => (h.asChild ? React.createElement('button', {}, label) : label);
            return React.createElement(Item, {
              ...scopeProps,
              key: it.slot,
              ref: itemRefs.get(it.slot),
              'data-slot-idx': it.slot,
              ...(h.asChild ? { asChild: true } : {}),
              ...(it.id !== null ? { tabStopId: it.id } : {}),
              focusable: it.focusable,
              ...(it.active ? { active: true } : {}),
              onPointerDown: () => {
                userHandlerCount++;
              },
              onFocus: () => {
                userHandlerCount++;
              },
              onKeyDown: () => {
                userHandlerCount++;
              },
              children: h.useRenderProp
                ? (flags: { isCurrentTabStop: boolean; hasTabStop: boolean }) => {
                    latestRenderFlags.set(it.slot, flags);
                    return makeContent();
                  }
                : makeContent(),
            });
          });
        const groupProps = {
          ...scopeProps,
          ref: groupRef,
          'data-roving-group': 'yes',
          orientation: h.orientation,
          ...(h.asChild ? { asChild: true } : {}),
          ...(controlled
            ? { currentTabStopId: h.initialTabStop }
            : h.initialTabStop !== null
              ? { defaultCurrentTabStopId: h.initialTabStop }
              : {}),
          onCurrentTabStopIdChange: (next: string | null) => {
            changes.push(next === null ? null : explicitIds.has(next) ? next : '__auto__');
          },
          onEntryFocus: (ev: { type: string; defaultPrevented: boolean; preventDefault: () => void }) => {
            lastEntryEventType = ev.type;
            lastEntryBefore = ev.defaultPrevented;
            if (preventNextEntry) ev.preventDefault();
            lastEntryAfter = ev.defaultPrevented;
          },
          onPointerDown: () => {
            userHandlerCount++;
          },
          onFocus: () => {
            userHandlerCount++;
          },
          onBlur: () => {
            userHandlerCount++;
          },
        };
        return h.asChild
          ? React.createElement(Root, groupProps, React.createElement('section', {}, ...itemElements))
          : React.createElement(Root, groupProps, ...itemElements);
      };

      const Screen = ({ items, controlled }: { items: typeof state.items; controlled: boolean }) => {
        if (!h.nestedScope) {
          return React.createElement(InnerGroup, { items, controlled });
        }
        const hostScope = useInnerHostScope(undefined);
        const siblingScopeProps = useInnerRovingScope(hostScope.__scopeInnerHost as Record<string, unknown>);
        // Outer default-scoped group + sibling custom-scoped group must both stay isolated from InnerGroup.
        return React.createElement(
          Root,
          { 'data-outer-group': 'yes', orientation: 'horizontal' },
          React.createElement(Item, { tabStopId: 'outer-decoy', active: true, 'data-slot-idx': 998 }, 'outer'),
          React.createElement(
            Root,
            { ...siblingScopeProps, 'data-sibling-group': 'yes', orientation: 'horizontal' },
            React.createElement(
              Item,
              { ...siblingScopeProps, tabStopId: 'sibling-decoy', active: true, 'data-slot-idx': 999 },
              'sibling',
            ),
          ),
          React.createElement(InnerGroup, { items, controlled, ...hostScope }),
        );
      };

      const render = () => {
        React.act(() => {
          harness.root.render(Screen, {
            items: state.items.map((it) => ({ ...it })),
            controlled: state.controlled,
          });
        });
      };

      render();

      const readStepStateSnap = () => {
        const curMounted = state.items.filter((it) => it.mounted);
        return {
          groupTabIndex: harness.findGroup().props.tabIndex,
          itemTabIndices: curMounted.map((it) => harness.findItem(it.slot)!.props.tabIndex),
          renderFlags: h.useRenderProp ? curMounted.map((it) => latestRenderFlags.get(it.slot)!) : null,
        };
      };

      const stepResults: LifecycleSnap['stepResults'] = [];
      for (const act of h.actions) {
        const mounted = state.items.filter((it) => it.mounted);
        const beforeUser = userHandlerCount;
        lastEntryEventType = null;
        lastEntryBefore = null;
        lastEntryAfter = null;
        preventNextEntry = false;

        switch (act.op) {
          case 'groupPointerDown': {
            const res = harness.dispatch(harness.findGroup(), 'pointerdown');
            stepResults.push({
              op: act.op,
              focusedSlot: res.focusedSlot,
              defaultPrevented: res.defaultPrevented,
              entryEventType: lastEntryEventType,
              entryDefaultPreventedBefore: lastEntryBefore,
              entryDefaultPreventedAfter: lastEntryAfter,
              userHandlerCalled: userHandlerCount === beforeUser + 1,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'groupFocus': {
            preventNextEntry = act.preventEntry;
            const res = harness.dispatch(harness.findGroup(), 'focus', {}, act.selfTarget);
            stepResults.push({
              op: act.op,
              focusedSlot: res.focusedSlot,
              defaultPrevented: res.defaultPrevented,
              entryEventType: lastEntryEventType,
              entryDefaultPreventedBefore: lastEntryBefore,
              entryDefaultPreventedAfter: lastEntryAfter,
              userHandlerCalled: userHandlerCount === beforeUser + 1,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'groupBlur': {
            const res = harness.dispatch(harness.findGroup(), 'blur');
            stepResults.push({
              op: act.op,
              focusedSlot: res.focusedSlot,
              defaultPrevented: res.defaultPrevented,
              entryEventType: lastEntryEventType,
              entryDefaultPreventedBefore: lastEntryBefore,
              entryDefaultPreventedAfter: lastEntryAfter,
              userHandlerCalled: userHandlerCount === beforeUser + 1,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'itemPointerDown': {
            if (mounted.length === 0) break;
            const target = mounted[act.idx % mounted.length]!;
            const node = harness.findItem(target.slot)!;
            const res = harness.dispatch(node, 'pointerdown');
            stepResults.push({
              op: act.op,
              focusedSlot: res.focusedSlot,
              defaultPrevented: res.defaultPrevented,
              entryEventType: lastEntryEventType,
              entryDefaultPreventedBefore: lastEntryBefore,
              entryDefaultPreventedAfter: lastEntryAfter,
              userHandlerCalled: userHandlerCount === beforeUser + 1,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'itemFocus': {
            if (mounted.length === 0) break;
            const target = mounted[act.idx % mounted.length]!;
            const node = harness.findItem(target.slot)!;
            const res = harness.dispatch(node, 'focus');
            stepResults.push({
              op: act.op,
              focusedSlot: res.focusedSlot,
              defaultPrevented: res.defaultPrevented,
              entryEventType: lastEntryEventType,
              entryDefaultPreventedBefore: lastEntryBefore,
              entryDefaultPreventedAfter: lastEntryAfter,
              userHandlerCalled: userHandlerCount === beforeUser + 1,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'itemShiftTab': {
            if (mounted.length === 0) break;
            const target = mounted[act.idx % mounted.length]!;
            const node = harness.findItem(target.slot)!;
            const res = harness.dispatch(node, 'keydown', { key: 'Tab', shiftKey: true });
            stepResults.push({
              op: act.op,
              focusedSlot: res.focusedSlot,
              defaultPrevented: res.defaultPrevented,
              entryEventType: lastEntryEventType,
              entryDefaultPreventedBefore: lastEntryBefore,
              entryDefaultPreventedAfter: lastEntryAfter,
              userHandlerCalled: userHandlerCount === beforeUser + 1,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'setFocusable': {
            if (mounted.length === 0) break;
            const target = mounted[act.idx % mounted.length]!;
            target.focusable = act.focusable;
            render();
            stepResults.push({
              op: act.op,
              focusedSlot: null,
              defaultPrevented: false,
              entryEventType: null,
              entryDefaultPreventedBefore: null,
              entryDefaultPreventedAfter: null,
              userHandlerCalled: false,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'unmountLast': {
            if (mounted.length > 0) {
              mounted[mounted.length - 1]!.mounted = false;
              render();
            }
            stepResults.push({
              op: act.op,
              focusedSlot: null,
              defaultPrevented: false,
              entryEventType: null,
              entryDefaultPreventedBefore: null,
              entryDefaultPreventedAfter: null,
              userHandlerCalled: false,
              ...readStepStateSnap(),
            });
            break;
          }
          case 'toggleControlled': {
            state.controlled = !state.controlled;
            render();
            stepResults.push({
              op: act.op,
              focusedSlot: null,
              defaultPrevented: false,
              entryEventType: null,
              entryDefaultPreventedBefore: null,
              entryDefaultPreventedAfter: null,
              userHandlerCalled: false,
              ...readStepStateSnap(),
            });
            break;
          }
        }
      }

      const finalMounted = state.items.filter((it) => it.mounted);
      const groupNode = harness.findGroup();
      const finalState = readStepStateSnap();
      const snap: LifecycleSnap = {
        groupTag: groupNode.type,
        itemTags: finalMounted.map((it) => harness.findItem(it.slot)!.type),
        groupTabIndex: finalState.groupTabIndex,
        groupOrientation: groupNode.props['data-orientation'] ?? null,
        groupRefAttached: groupRef.current?.id === groupNode.id,
        itemRefsAttached: finalMounted.every(
          (it) => itemRefs.get(it.slot)?.current?.id === harness.findItem(it.slot)!.id,
        ),
        itemTabIndices: finalState.itemTabIndices,
        itemOrientations: finalMounted.map((it) => harness.findItem(it.slot)!.props['data-orientation'] ?? null),
        renderFlags: finalState.renderFlags,
        changes,
        warnedCaller: warnings.some((w) => w.startsWith('RovingFocusGroup is changing from ')),
        stepResults,
      };
      observe('snapshot', snap);
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    } finally {
      console.warn = origWarn;
      harness.dispose();
    }
  },
  check(_h, obs, expected) {
    return (
      differs('error', 'radix-roving-focus-entry-and-tabstop', valueAt(obs, 'error'), undefined, 'driver threw') ??
      differs('snapshot', 'radix-roving-focus-entry-and-tabstop', valueAt(obs, 'snapshot'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'ignores active item priority on entry focus',
      law: 'radix-roving-focus-entry-and-tabstop',
      history: { constructed: 'entry focus prefers active focusable item over currentTabStopId and first item' },
      corrupt: (trace) =>
        swap(trace, 'snapshot', (snap: LifecycleSnap) => ({
          ...snap,
          stepResults: snap.stepResults.map((s, idx) => (idx === 1 ? { ...s, focusedSlot: 0 } : s)),
        })),
    },
    {
      name: 'leaves group tabIndex at 0 when no focusable items remain',
      law: 'radix-roving-focus-entry-and-tabstop',
      history: { constructed: 'disabling or unmounting the last focusable item drops group tabIndex to -1' },
      corrupt: (trace) => swap(trace, 'snapshot', (snap: LifecycleSnap) => ({ ...snap, groupTabIndex: 0 })),
    },
    {
      name: 'leaks outer decoy item into nested scoped group on entry focus',
      law: 'radix-roving-focus-entry-and-tabstop',
      history: { constructed: 'nested custom-scoped group isolates its collection and tabStop from an outer group' },
      corrupt: (trace) =>
        swap(trace, 'snapshot', (snap: LifecycleSnap) => ({
          ...snap,
          stepResults: snap.stepResults.map((s, idx) => (idx === 0 ? { ...s, focusedSlot: 999 } : s)),
        })),
    },
    {
      name: 'keeps intermediate group tabIndex at 0 during Shift+Tab before blur resets it',
      law: 'radix-roving-focus-entry-and-tabstop',
      history: {
        constructed:
          'asChild forwards refs, tabIndex, handlers, and entry focus onto slotted section and button elements',
      },
      corrupt: (trace) =>
        swap(trace, 'snapshot', (snap: LifecycleSnap) => ({
          ...snap,
          stepResults: snap.stepResults.map((s, idx) => (idx === 0 ? { ...s, groupTabIndex: 0 } : s)),
        })),
    },
  ],
});
