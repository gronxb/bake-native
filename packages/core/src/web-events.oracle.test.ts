/*
This oracle owns WHATWG DOM `Event`, `CustomEvent`, and `EventTarget` dispatch, listener
registration, cancellation, and propagation parity in `packages/core/src/web-events.js`. It
observes `new Event(type, init)`, `new CustomEvent(type, init)`, `addEventListener`,
`removeEventListener`, `dispatchEvent`, `preventDefault`, `stopPropagation`,
`stopImmediatePropagation`, `composedPath`, `isTrusted`, and `{ once, capture, passive, signal }`
options on an isolated `installWebEvents` sandbox.

```ts
target.addEventListener('x', fn, { capture: false }); target.addEventListener('x', fn, { capture: true }) // → both run in registration order
target.addEventListener('x', fn, { once: true }) // → removed before callback runs (self re-add succeeds, does not re-run in same dispatch)
target.addEventListener('x', (e) => e.preventDefault(), { passive: true }) // → defaultPrevented stays false
target.addEventListener('x', (e) => target.dispatchEvent(e)) // → throws DOMException('InvalidStateError')
```

A naive listener list breaks on `EventTarget`'s subtle rules: deduplication keys on
`(type, callback, capture)` so the same function with `capture: false` and `capture: true` forms
two distinct entries; `{ once: true }` removes the entry before invoking the callback so self
re-registration succeeds without re-firing in the same snapshotted dispatch; `{ passive: true }`
silently suppresses `preventDefault()` and `returnValue = false`; `stopPropagation()` still allows
sibling listeners on the same target to run whereas `stopImmediatePropagation()` halts them
immediately; and an `{ signal }` abort removes a listener immediately even mid-dispatch.

Three moving parts govern the contract. Registration validates arguments, normalizes boolean or
dictionary options, skips already-aborted `AbortSignal`s, deduplicates by `(type, callback, capture)`,
and wires abort cleanup. Dispatch snapshots the current listener list, sets `eventPhase` to
`AT_TARGET` and `composedPath()` to `[target]`, honors mid-dispatch removals and `once` pre-removal,
invokes functions with `this === target` and `{ handleEvent }` objects with `this === listener`,
and resets `eventPhase`, `currentTarget`, `composedPath`, and stop flags on exit while preserving
`target` and `defaultPrevented`. Cancellation updates `defaultPrevented` only when `cancelable` is
true and the listener is not passive, and re-entrant dispatch of an active event throws
`DOMException` `InvalidStateError`.

Law (`web-events-dispatch-parity`): For every sequence of `EventTarget` listener registrations,
removals, `AbortSignal` aborts, `Event`/`CustomEvent` dispatches, re-dispatches, and invalid API
calls, BakeNative `Event`, `CustomEvent`, and `EventTarget` produce the exact same listener
invocation order, `this` binding, event flags (`eventPhase`, `target`, `currentTarget`,
`composedPath`, `isTrusted`, `defaultPrevented`, `returnValue`, `cancelBubble`, `detail`),
`dispatchEvent` return values, and error outcomes required by WHATWG DOM Standard §2.2–§2.9.

The model is a pure WHATWG DOM §2.2–§2.9 state machine over an abstract listener list and event
record (with WebIDL error cases cross-checked against Node's native `Event`, `CustomEvent`, and
`EventTarget`), never importing production code. Node 24's own `EventTarget` cannot serve directly
as the dispatch oracle because Node v24.14 deviates from WHATWG DOM §2.9 in five places: it throws
`ERR_EVENT_RECURSION` instead of `InvalidStateError`, ignores boolean `true` in
`removeEventListener`, clears `eventPhase`/`currentTarget`/`composedPath` after the first listener,
leaves `cancelBubble` set after dispatch, and walks a live listener list instead of a snapshot. The
driver runs each history against a fresh `installDOMException` + `installWebEvents` +
`installWebAbort` sandbox and records only plain serializable data. Constructed histories force all
eight required states (`dedup-and-capture`, `once-and-readd`, `passive-and-cancelable`,
`stop-propagation-vs-immediate`, `abort-signal-cleanup`, `handle-event-object`,
`reentrant-dispatch-error`, `invalid-calls`).

Limits: Throwing listener error isolation, legacy `initEvent`/`initCustomEvent`, and `timeStamp`
monotonicity are covered in `web-events.test.ts`; standalone `EventTarget` has no DOM ancestor tree
so only `AT_TARGET` and `NONE` phases occur during dispatch.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installDOMException } from './dom-exception.js';
import { installWebAbort } from './web-abort.js';
import { installWebEvents } from './web-events.js';

type ListenerAction =
  | 'noop'
  | 'preventDefault'
  | 'returnValueFalse'
  | 'stopPropagation'
  | 'stopImmediatePropagation'
  | 'reentrantDispatch'
  | 'removeNext'
  | 'addLate'
  | 'abortSignal0'
  | 'readdSelf';

type ListenerKind = 'fn' | 'handleEvent';

type InvalidOpKind =
  | 'event-no-args'
  | 'event-no-new'
  | 'event-bad-init'
  | 'custom-no-args'
  | 'custom-no-new'
  | 'custom-bad-init'
  | 'add-1-arg'
  | 'add-bad-cb'
  | 'add-bad-signal-obj'
  | 'add-bad-signal-null'
  | 'remove-1-arg'
  | 'remove-bad-cb'
  | 'dispatch-0-args'
  | 'dispatch-non-event';

type EventOp =
  | {
      op: 'add';
      type: string;
      slot: number;
      kind: ListenerKind;
      action: ListenerAction;
      capture: boolean;
      once: boolean;
      passive: boolean;
      signalIdx: number | null;
      boolOpts: boolean;
    }
  | {
      op: 'remove';
      type: string;
      slot: number;
      kind: ListenerKind;
      capture: boolean;
      boolOpts: boolean;
    }
  | {
      op: 'abort';
      controllerIdx: number;
    }
  | {
      op: 'dispatch';
      ctor: 'Event' | 'CustomEvent';
      type: string;
      bubbles: boolean;
      cancelable: boolean;
      composed: boolean;
      detail: string | number | boolean | null | undefined;
      preCancel: boolean;
    }
  | {
      op: 'redispatchLast';
    }
  | {
      op: 'invalid';
      kind: InvalidOpKind;
    };

interface History {
  ops: EventOp[];
}

interface CallRecord {
  slot: number;
  kind: ListenerKind;
  thisOk: boolean;
  eventPhase: number;
  targetOk: boolean;
  currentTargetOk: boolean;
  composedPathLen: number;
  isTrusted: boolean;
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
  detail: string | number | boolean | null | undefined;
  defaultPreventedBefore: boolean;
  defaultPreventedAfter: boolean;
  cancelBubbleAfter: boolean;
  reentrantError: { name: string; code: number | null } | null;
}

interface PostEventSnapshot {
  eventPhase: number;
  targetOk: boolean;
  srcElementOk: boolean;
  currentTargetIsNull: boolean;
  composedPathLen: number;
  defaultPrevented: boolean;
  returnValue: boolean;
  cancelBubble: boolean;
  isTrusted: boolean;
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
  detail: string | number | boolean | null | undefined;
}

type StepOutcome =
  | { kind: 'ok' }
  | {
      kind: 'dispatch';
      returned: boolean;
      calls: CallRecord[];
      post: PostEventSnapshot;
    }
  | { kind: 'skipped' }
  | { kind: 'error'; name: string };

interface Expected {
  phaseConstants: [number, number, number, number];
  steps: StepOutcome[];
}

interface EventLike {
  readonly type: string;
  readonly target: unknown;
  readonly srcElement: unknown;
  readonly currentTarget: unknown;
  readonly eventPhase: number;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly composed: boolean;
  readonly defaultPrevented: boolean;
  readonly isTrusted: boolean;
  returnValue: boolean;
  cancelBubble: boolean;
  detail?: unknown;
  composedPath(): unknown[];
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
}

interface EventCtorLike {
  new (type: string, init?: unknown): EventLike;
  readonly NONE: number;
  readonly CAPTURING_PHASE: number;
  readonly AT_TARGET: number;
  readonly BUBBLING_PHASE: number;
}

interface EventTargetLike {
  addEventListener(type: string, callback: unknown, options?: unknown): void;
  removeEventListener(type: string, callback: unknown, options?: unknown): void;
  dispatchEvent(event: unknown): boolean;
}

interface AbortControllerLike {
  readonly signal: unknown;
  abort(reason?: unknown): void;
}

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function runInvalidCall(
  EvCtor: EventCtorLike,
  CustomEvCtor: new (type: string, init?: unknown) => EventLike,
  target: EventTargetLike,
  kind: InvalidOpKind,
): void {
  const dummyCb = () => {};
  switch (kind) {
    case 'event-no-args':
      new (EvCtor as unknown as new () => unknown)();
      return;
    case 'event-no-new':
      (EvCtor as unknown as (t: string) => unknown)('click');
      return;
    case 'event-bad-init':
      new EvCtor('click', 42);
      return;
    case 'custom-no-args':
      new (CustomEvCtor as unknown as new () => unknown)();
      return;
    case 'custom-no-new':
      (CustomEvCtor as unknown as (t: string) => unknown)('custom');
      return;
    case 'custom-bad-init':
      new CustomEvCtor('custom', 'bad');
      return;
    case 'add-1-arg':
      (target.addEventListener as unknown as (t: string) => void)('click');
      return;
    case 'add-bad-cb':
      target.addEventListener('click', 123);
      return;
    case 'add-bad-signal-obj':
      target.addEventListener('click', dummyCb, { signal: {} });
      return;
    case 'add-bad-signal-null':
      target.addEventListener('click', dummyCb, { signal: null });
      return;
    case 'remove-1-arg':
      (target.removeEventListener as unknown as (t: string) => void)('click');
      return;
    case 'remove-bad-cb':
      target.removeEventListener('click', 'not-a-fn');
      return;
    case 'dispatch-0-args':
      (target.dispatchEvent as unknown as () => void)();
      return;
    case 'dispatch-non-event':
      target.dispatchEvent({});
      return;
  }
}

// ---- The model: pure WHATWG DOM §2.2–§2.9 state machine (plus Node native WebIDL error validation). ----

interface ModelListener {
  type: string;
  slot: number;
  kind: ListenerKind;
  capture: boolean;
  once: boolean;
  passive: boolean;
  signalIdx: number | null;
  removed: boolean;
}

interface ModelEvent {
  ctor: 'Event' | 'CustomEvent';
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
  detail: string | number | boolean | null | undefined;
  defaultPrevented: boolean;
  stopPropagation: boolean;
  stopImmediatePropagation: boolean;
}

function model(h: History): Expected {
  const aborted = [false, false, false];
  const listeners: ModelListener[] = [];
  const slotAction = new Map<string, ListenerAction>();
  let lastEvent: ModelEvent | null = null;
  const nativeTarget = new globalThis.EventTarget() as unknown as EventTargetLike;

  const addListener = (
    type: string,
    slot: number,
    kind: ListenerKind,
    capture: boolean,
    once: boolean,
    passive: boolean,
    signalIdx: number | null,
  ) => {
    // WHATWG DOM §2.6: already-aborted signal skips registration.
    if (signalIdx !== null && aborted[signalIdx]) return;
    // Deduplicate by (type, callback identity = (slot, kind), capture).
    if (
      listeners.some(
        (l) => !l.removed && l.type === type && l.slot === slot && l.kind === kind && l.capture === capture,
      )
    ) {
      return;
    }
    listeners.push({ type, slot, kind, capture, once, passive, signalIdx, removed: false });
  };

  const removeListener = (type: string, slot: number, kind: ListenerKind, capture: boolean) => {
    const idx = listeners.findIndex(
      (l) => !l.removed && l.type === type && l.slot === slot && l.kind === kind && l.capture === capture,
    );
    if (idx >= 0) {
      listeners[idx]!.removed = true;
      listeners.splice(idx, 1);
    }
  };

  const abortController = (idx: number) => {
    if (aborted[idx]) return;
    aborted[idx] = true;
    for (let i = listeners.length - 1; i >= 0; i--) {
      if (listeners[i]!.signalIdx === idx) {
        listeners[i]!.removed = true;
        listeners.splice(i, 1);
      }
    }
  };

  const dispatchModelEvent = (ev: ModelEvent): Extract<StepOutcome, { kind: 'dispatch' }> => {
    const calls: CallRecord[] = [];
    // WHATWG DOM §2.9: snapshot listeners before inner invoke.
    const snapshot = listeners.filter((l) => l.type === ev.type);
    for (const entry of snapshot) {
      if (ev.stopImmediatePropagation) break;
      if (entry.removed) continue;
      if (entry.once) {
        entry.removed = true;
        const pos = listeners.indexOf(entry);
        if (pos >= 0) listeners.splice(pos, 1);
      }
      const action = slotAction.get(`${entry.slot}:${entry.kind}`) ?? 'noop';
      const defaultPreventedBefore = ev.defaultPrevented;
      let reentrantError: { name: string; code: number | null } | null = null;

      if (action === 'preventDefault' || action === 'returnValueFalse') {
        if (ev.cancelable && !entry.passive) ev.defaultPrevented = true;
      } else if (action === 'stopPropagation') {
        ev.stopPropagation = true;
      } else if (action === 'stopImmediatePropagation') {
        ev.stopPropagation = true;
        ev.stopImmediatePropagation = true;
      } else if (action === 'reentrantDispatch') {
        // WHATWG DOM §2.9 step 1: dispatching an event with dispatch flag set throws InvalidStateError (code 11).
        reentrantError = { name: 'InvalidStateError', code: 11 };
      } else if (action === 'removeNext') {
        const nextSlot = (entry.slot + 1) % 6;
        removeListener(ev.type, nextSlot, 'fn', false);
      } else if (action === 'addLate') {
        slotAction.set('5:fn', 'noop');
        addListener(ev.type, 5, 'fn', false, false, false, null);
      } else if (action === 'abortSignal0') {
        abortController(0);
      } else if (action === 'readdSelf') {
        addListener(ev.type, entry.slot, entry.kind, false, true, false, null);
      }

      calls.push({
        slot: entry.slot,
        kind: entry.kind,
        thisOk: true,
        eventPhase: 2,
        targetOk: true,
        currentTargetOk: true,
        composedPathLen: 1,
        isTrusted: false,
        type: ev.type,
        bubbles: ev.bubbles,
        cancelable: ev.cancelable,
        composed: ev.composed,
        detail: ev.ctor === 'CustomEvent' ? ev.detail : undefined,
        defaultPreventedBefore,
        defaultPreventedAfter: ev.defaultPrevented,
        cancelBubbleAfter: ev.stopPropagation,
        reentrantError,
      });
      if (ev.stopImmediatePropagation) break;
    }

    // WHATWG DOM §2.9 step 20: unset stop propagation & stop immediate propagation flags on exit.
    ev.stopPropagation = false;
    ev.stopImmediatePropagation = false;

    return {
      kind: 'dispatch',
      returned: !ev.defaultPrevented,
      calls,
      post: {
        eventPhase: 0,
        targetOk: true,
        srcElementOk: true,
        currentTargetIsNull: true,
        composedPathLen: 0,
        defaultPrevented: ev.defaultPrevented,
        returnValue: !ev.defaultPrevented,
        cancelBubble: false,
        isTrusted: false,
        type: ev.type,
        bubbles: ev.bubbles,
        cancelable: ev.cancelable,
        composed: ev.composed,
        detail: ev.ctor === 'CustomEvent' ? ev.detail : undefined,
      },
    };
  };

  const steps: StepOutcome[] = [];
  for (const step of h.ops) {
    switch (step.op) {
      case 'add': {
        slotAction.set(`${step.slot}:${step.kind}`, step.action);
        const once = step.boolOpts ? false : step.once;
        const passive = step.boolOpts ? false : step.passive;
        const signalIdx = step.boolOpts ? null : step.signalIdx;
        addListener(step.type, step.slot, step.kind, step.capture, once, passive, signalIdx);
        steps.push({ kind: 'ok' });
        break;
      }
      case 'remove': {
        removeListener(step.type, step.slot, step.kind, step.capture);
        steps.push({ kind: 'ok' });
        break;
      }
      case 'abort': {
        abortController(step.controllerIdx);
        steps.push({ kind: 'ok' });
        break;
      }
      case 'dispatch': {
        const ev: ModelEvent = {
          ctor: step.ctor,
          type: step.type,
          bubbles: step.bubbles,
          cancelable: step.cancelable,
          composed: step.composed,
          detail: step.ctor === 'CustomEvent' ? (step.detail === undefined ? null : step.detail) : undefined,
          defaultPrevented: step.preCancel && step.cancelable,
          stopPropagation: false,
          stopImmediatePropagation: false,
        };
        lastEvent = ev;
        steps.push(dispatchModelEvent(ev));
        break;
      }
      case 'redispatchLast': {
        if (!lastEvent) {
          steps.push({ kind: 'skipped' });
        } else {
          steps.push(dispatchModelEvent(lastEvent));
        }
        break;
      }
      case 'invalid': {
        try {
          runInvalidCall(
            globalThis.Event as unknown as EventCtorLike,
            globalThis.CustomEvent as unknown as new (t: string, i?: unknown) => EventLike,
            nativeTarget,
            step.kind,
          );
          steps.push({ kind: 'ok' });
        } catch (err) {
          steps.push({ kind: 'error', name: errorNameOf(err) });
        }
        break;
      }
    }
  }

  return {
    phaseConstants: [
      globalThis.Event.NONE,
      globalThis.Event.CAPTURING_PHASE,
      globalThis.Event.AT_TARGET,
      globalThis.Event.BUBBLING_PHASE,
    ],
    steps,
  };
}

// ---- The histories (strictly invertible arbitraries). ----

const eventTypeArb = fc.constantFrom('click', 'change', 'custom', '');
const slotArb = fc.integer({ min: 0, max: 5 });
const kindArb = fc.constantFrom<ListenerKind>('fn', 'handleEvent');
const actionArb = fc.constantFrom<ListenerAction>(
  'noop',
  'preventDefault',
  'returnValueFalse',
  'stopPropagation',
  'stopImmediatePropagation',
  'reentrantDispatch',
  'removeNext',
  'addLate',
  'abortSignal0',
  'readdSelf',
);
const signalIdxArb: fc.Arbitrary<number | null> = fc.option(fc.integer({ min: 0, max: 2 }), { nil: null });
const detailArb: fc.Arbitrary<string | number | boolean | null | undefined> = fc.constantFrom(
  undefined,
  null,
  '',
  'payload',
  0,
  42,
  false,
  true,
);
const invalidKindArb = fc.constantFrom<InvalidOpKind>(
  'event-no-args',
  'event-no-new',
  'event-bad-init',
  'custom-no-args',
  'custom-no-new',
  'custom-bad-init',
  'add-1-arg',
  'add-bad-cb',
  'add-bad-signal-obj',
  'add-bad-signal-null',
  'remove-1-arg',
  'remove-bad-cb',
  'dispatch-0-args',
  'dispatch-non-event',
);

const opArb: fc.Arbitrary<EventOp> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      op: fc.constant<'add'>('add'),
      type: eventTypeArb,
      slot: slotArb,
      kind: kindArb,
      action: actionArb,
      capture: fc.boolean(),
      once: fc.boolean(),
      passive: fc.boolean(),
      signalIdx: signalIdxArb,
      boolOpts: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'remove'>('remove'),
      type: eventTypeArb,
      slot: slotArb,
      kind: kindArb,
      capture: fc.boolean(),
      boolOpts: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'abort'>('abort'),
      controllerIdx: fc.integer({ min: 0, max: 2 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant<'dispatch'>('dispatch'),
      ctor: fc.constantFrom<'Event' | 'CustomEvent'>('Event', 'CustomEvent'),
      type: eventTypeArb,
      bubbles: fc.boolean(),
      cancelable: fc.boolean(),
      composed: fc.boolean(),
      detail: detailArb,
      preCancel: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant<'redispatchLast'>('redispatchLast'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'invalid'>('invalid'),
      kind: invalidKindArb,
    }),
  },
);

const arbitrary: fc.Arbitrary<History> = fc.record({
  ops: fc.array(opArb, { minLength: 1, maxLength: 12 }),
});

const STATES = [
  'dedup-and-capture',
  'once-and-readd',
  'passive-and-cancelable',
  'stop-propagation-vs-immediate',
  'abort-signal-cleanup',
  'handle-event-object',
  'reentrant-dispatch-error',
  'invalid-calls',
] as const;

function reached(h: History, _trace: ReadonlyArray<Observation>, e: Expected): string[] {
  const out: string[] = [];
  const capByKey = new Map<string, Set<boolean>>();
  let hasOnceReadd = false;
  let hasPassive = false;
  let hasStopProp = false;
  let hasStopImm = false;
  let hasAbortSignal = false;
  let hasHandleEventCall = false;
  let hasReentrantErr = false;
  let hasInvalidErr = false;

  for (let i = 0; i < h.ops.length; i++) {
    const op = h.ops[i]!;
    const st = e.steps[i];
    if (op.op === 'add') {
      const k = `${op.type}:${op.slot}:${op.kind}`;
      let set = capByKey.get(k);
      if (!set) {
        set = new Set();
        capByKey.set(k, set);
      }
      set.add(op.capture);
      if (op.once && op.action === 'readdSelf') hasOnceReadd = true;
      if (op.passive && !op.boolOpts && (op.action === 'preventDefault' || op.action === 'returnValueFalse')) {
        hasPassive = true;
      }
      if (op.action === 'stopPropagation') hasStopProp = true;
      if (op.action === 'stopImmediatePropagation') hasStopImm = true;
      if (op.signalIdx !== null && !op.boolOpts) hasAbortSignal = true;
    } else if (op.op === 'invalid' && st?.kind === 'error') {
      hasInvalidErr = true;
    }
    if (st?.kind === 'dispatch') {
      for (const c of st.calls) {
        if (c.kind === 'handleEvent') hasHandleEventCall = true;
        if (c.reentrantError && c.reentrantError.name === 'InvalidStateError') hasReentrantErr = true;
      }
    }
  }

  for (const s of capByKey.values()) {
    if (s.size >= 2) {
      out.push('dedup-and-capture');
      break;
    }
  }
  if (hasOnceReadd) out.push('once-and-readd');
  if (hasPassive) out.push('passive-and-cancelable');
  if (hasStopProp && hasStopImm) out.push('stop-propagation-vs-immediate');
  if (hasAbortSignal && h.ops.some((o) => o.op === 'abort' || (o.op === 'add' && o.action === 'abortSignal0'))) {
    out.push('abort-signal-cleanup');
  }
  if (hasHandleEventCall) out.push('handle-event-object');
  if (hasReentrantErr) out.push('reentrant-dispatch-error');
  if (hasInvalidErr) out.push('invalid-calls');

  return out;
}

const constructed = [
  {
    name: 'dedup same capture and keep distinct capture phases',
    enters: ['dedup-and-capture'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'noop',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'noop',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: true,
        },
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'noop',
          capture: true,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: true,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: true,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
        { op: 'remove', type: 'click', slot: 0, kind: 'fn', capture: true, boolOpts: true },
        { op: 'redispatchLast' },
      ],
    }),
  },
  {
    name: 'once listener removes before invoke and permits self re-add',
    enters: ['once-and-readd'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'readdSelf',
          capture: false,
          once: true,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'add',
          type: 'click',
          slot: 1,
          kind: 'fn',
          action: 'noop',
          capture: false,
          once: true,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
      ],
    }),
  },
  {
    name: 'passive listener ignores preventDefault while active cancelable listener cancels',
    enters: ['passive-and-cancelable'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'preventDefault',
          capture: false,
          once: false,
          passive: true,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'add',
          type: 'click',
          slot: 1,
          kind: 'fn',
          action: 'returnValueFalse',
          capture: false,
          once: false,
          passive: true,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: false,
          cancelable: true,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
        {
          op: 'add',
          type: 'click',
          slot: 2,
          kind: 'fn',
          action: 'preventDefault',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: false,
          cancelable: true,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
      ],
    }),
  },
  {
    name: 'stopPropagation allows siblings while stopImmediatePropagation halts them',
    enters: ['stop-propagation-vs-immediate'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'stopPropagation',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'add',
          type: 'click',
          slot: 1,
          kind: 'fn',
          action: 'stopImmediatePropagation',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'add',
          type: 'click',
          slot: 2,
          kind: 'fn',
          action: 'noop',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: true,
          cancelable: true,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
      ],
    }),
  },
  {
    name: 'AbortSignal removes listener mid-dispatch and skips pre-aborted registration',
    enters: ['abort-signal-cleanup'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'change',
          slot: 0,
          kind: 'fn',
          action: 'abortSignal0',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'add',
          type: 'change',
          slot: 1,
          kind: 'fn',
          action: 'noop',
          capture: false,
          once: false,
          passive: false,
          signalIdx: 0,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'change',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
        {
          op: 'add',
          type: 'change',
          slot: 2,
          kind: 'fn',
          action: 'noop',
          capture: false,
          once: false,
          passive: false,
          signalIdx: 0,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'change',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
      ],
    }),
  },
  {
    name: 'handleEvent object listener with CustomEvent detail and mid-dispatch addLate',
    enters: ['handle-event-object'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'custom',
          slot: 0,
          kind: 'handleEvent',
          action: 'addLate',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'CustomEvent',
          type: 'custom',
          bubbles: true,
          cancelable: true,
          composed: true,
          detail: 'payload',
          preCancel: false,
        },
        {
          op: 'dispatch',
          ctor: 'CustomEvent',
          type: 'custom',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
      ],
    }),
  },
  {
    name: 're-entrant dispatchEvent throws InvalidStateError DOMException',
    enters: ['reentrant-dispatch-error'],
    build: (): History => ({
      ops: [
        {
          op: 'add',
          type: 'click',
          slot: 0,
          kind: 'fn',
          action: 'reentrantDispatch',
          capture: false,
          once: false,
          passive: false,
          signalIdx: null,
          boolOpts: false,
        },
        {
          op: 'dispatch',
          ctor: 'Event',
          type: 'click',
          bubbles: false,
          cancelable: false,
          composed: false,
          detail: undefined,
          preCancel: false,
        },
      ],
    }),
  },
  {
    name: 'invalid constructor and EventTarget method arguments throw TypeError',
    enters: ['invalid-calls'],
    build: (): History => ({
      ops: [
        { op: 'invalid', kind: 'event-no-args' },
        { op: 'invalid', kind: 'event-no-new' },
        { op: 'invalid', kind: 'event-bad-init' },
        { op: 'invalid', kind: 'custom-no-args' },
        { op: 'invalid', kind: 'custom-no-new' },
        { op: 'invalid', kind: 'add-1-arg' },
        { op: 'invalid', kind: 'add-bad-cb' },
        { op: 'invalid', kind: 'add-bad-signal-obj' },
        { op: 'invalid', kind: 'add-bad-signal-null' },
        { op: 'invalid', kind: 'remove-1-arg' },
        { op: 'invalid', kind: 'dispatch-0-args' },
        { op: 'invalid', kind: 'dispatch-non-event' },
      ],
    }),
  },
];

// ---- The driver and check. ----

function runBakeEvents(h: History): Expected {
  const g: Record<string, unknown> = {};
  installDOMException(g, { force: true });
  const {
    Event: EvCtor,
    CustomEvent: CustomEvCtor,
    EventTarget: TargetCtor,
  } = installWebEvents(g, {
    force: true,
  }) as unknown as {
    Event: EventCtorLike;
    CustomEvent: new (type: string, init?: unknown) => EventLike;
    EventTarget: new () => EventTargetLike;
  };
  const { AbortController: ControllerCtor } = installWebAbort(g, { force: true }) as unknown as {
    AbortController: new () => AbortControllerLike;
  };

  const target = new TargetCtor();
  const controllers = [new ControllerCtor(), new ControllerCtor(), new ControllerCtor()];

  let activeCalls: CallRecord[] | null = null;
  let lastEvent: EventLike | null = null;
  let lastIsCustom = false;

  const slotAction = new Map<string, ListenerAction>();
  const fnPool = new Map<number, (e: EventLike) => void>();
  const objPool = new Map<number, { handleEvent(e: EventLike): void }>();

  const invokeBody = (slot: number, kind: ListenerKind, thisVal: unknown, expectedThis: unknown, e: EventLike) => {
    const action = slotAction.get(`${slot}:${kind}`) ?? 'noop';
    const defaultPreventedBefore = e.defaultPrevented;
    let reentrantError: { name: string; code: number | null } | null = null;

    if (action === 'preventDefault') {
      e.preventDefault();
    } else if (action === 'returnValueFalse') {
      e.returnValue = false;
    } else if (action === 'stopPropagation') {
      e.stopPropagation();
    } else if (action === 'stopImmediatePropagation') {
      e.stopImmediatePropagation();
    } else if (action === 'reentrantDispatch') {
      try {
        target.dispatchEvent(e);
      } catch (err) {
        const errObj = err as { name?: string; code?: unknown };
        reentrantError = {
          name: errorNameOf(err),
          code: typeof errObj?.code === 'number' ? errObj.code : null,
        };
      }
    } else if (action === 'removeNext') {
      const nextSlot = (slot + 1) % 6;
      const nextCb = fnPool.get(nextSlot);
      if (nextCb) target.removeEventListener(e.type, nextCb, false);
    } else if (action === 'addLate') {
      const lateCb = getCallback(5, 'fn');
      slotAction.set('5:fn', 'noop');
      target.addEventListener(e.type, lateCb, false);
    } else if (action === 'abortSignal0') {
      controllers[0]!.abort('mid-dispatch');
    } else if (action === 'readdSelf') {
      const selfCb = getCallback(slot, kind);
      target.addEventListener(e.type, selfCb, { once: true });
    }

    if (activeCalls) {
      const path = e.composedPath();
      activeCalls.push({
        slot,
        kind,
        thisOk: thisVal === expectedThis,
        eventPhase: e.eventPhase,
        targetOk: e.target === target,
        currentTargetOk: e.currentTarget === target,
        composedPathLen: path.length === 1 && path[0] === target ? 1 : -path.length - 1,
        isTrusted: e.isTrusted,
        type: e.type,
        bubbles: e.bubbles,
        cancelable: e.cancelable,
        composed: e.composed,
        detail: lastIsCustom ? (e.detail as CallRecord['detail']) : undefined,
        defaultPreventedBefore,
        defaultPreventedAfter: e.defaultPrevented,
        cancelBubbleAfter: e.cancelBubble,
        reentrantError,
      });
    }
  };

  function getCallback(slot: number, kind: ListenerKind): unknown {
    if (kind === 'fn') {
      let fn = fnPool.get(slot);
      if (!fn) {
        fn = function (this: unknown, e: EventLike) {
          invokeBody(slot, 'fn', this, target, e);
        };
        fnPool.set(slot, fn);
      }
      return fn;
    }
    let obj = objPool.get(slot);
    if (!obj) {
      obj = {
        handleEvent(this: unknown, e: EventLike) {
          invokeBody(slot, 'handleEvent', this, obj, e);
        },
      };
      objPool.set(slot, obj);
    }
    return obj;
  }

  const steps: StepOutcome[] = [];
  for (const step of h.ops) {
    try {
      switch (step.op) {
        case 'add': {
          const cb = getCallback(step.slot, step.kind);
          slotAction.set(`${step.slot}:${step.kind}`, step.action);
          const opts = step.boolOpts
            ? step.capture
            : {
                capture: step.capture,
                once: step.once,
                passive: step.passive,
                ...(step.signalIdx !== null ? { signal: controllers[step.signalIdx]!.signal } : {}),
              };
          target.addEventListener(step.type, cb, opts);
          steps.push({ kind: 'ok' });
          break;
        }
        case 'remove': {
          const cb = getCallback(step.slot, step.kind);
          const opts = step.boolOpts ? step.capture : { capture: step.capture };
          target.removeEventListener(step.type, cb, opts);
          steps.push({ kind: 'ok' });
          break;
        }
        case 'abort': {
          controllers[step.controllerIdx]!.abort(`abort-${step.controllerIdx}`);
          steps.push({ kind: 'ok' });
          break;
        }
        case 'dispatch': {
          const init =
            step.ctor === 'CustomEvent'
              ? {
                  bubbles: step.bubbles,
                  cancelable: step.cancelable,
                  composed: step.composed,
                  ...(step.detail !== undefined ? { detail: step.detail } : {}),
                }
              : {
                  bubbles: step.bubbles,
                  cancelable: step.cancelable,
                  composed: step.composed,
                };
          const ev = step.ctor === 'CustomEvent' ? new CustomEvCtor(step.type, init) : new EvCtor(step.type, init);
          if (step.preCancel) ev.preventDefault();
          lastEvent = ev;
          lastIsCustom = step.ctor === 'CustomEvent';
          activeCalls = [];
          const returned = target.dispatchEvent(ev);
          const calls = activeCalls;
          activeCalls = null;
          steps.push({
            kind: 'dispatch',
            returned,
            calls,
            post: {
              eventPhase: ev.eventPhase,
              targetOk: ev.target === target,
              srcElementOk: ev.srcElement === target,
              currentTargetIsNull: ev.currentTarget === null,
              composedPathLen: ev.composedPath().length,
              defaultPrevented: ev.defaultPrevented,
              returnValue: ev.returnValue,
              cancelBubble: ev.cancelBubble,
              isTrusted: ev.isTrusted,
              type: ev.type,
              bubbles: ev.bubbles,
              cancelable: ev.cancelable,
              composed: ev.composed,
              detail: lastIsCustom ? (ev.detail as PostEventSnapshot['detail']) : undefined,
            },
          });
          break;
        }
        case 'redispatchLast': {
          if (!lastEvent) {
            steps.push({ kind: 'skipped' });
            break;
          }
          activeCalls = [];
          const returned = target.dispatchEvent(lastEvent);
          const calls = activeCalls;
          activeCalls = null;
          steps.push({
            kind: 'dispatch',
            returned,
            calls,
            post: {
              eventPhase: lastEvent.eventPhase,
              targetOk: lastEvent.target === target,
              srcElementOk: lastEvent.srcElement === target,
              currentTargetIsNull: lastEvent.currentTarget === null,
              composedPathLen: lastEvent.composedPath().length,
              defaultPrevented: lastEvent.defaultPrevented,
              returnValue: lastEvent.returnValue,
              cancelBubble: lastEvent.cancelBubble,
              isTrusted: lastEvent.isTrusted,
              type: lastEvent.type,
              bubbles: lastEvent.bubbles,
              cancelable: lastEvent.cancelable,
              composed: lastEvent.composed,
              detail: lastIsCustom ? (lastEvent.detail as PostEventSnapshot['detail']) : undefined,
            },
          });
          break;
        }
        case 'invalid': {
          runInvalidCall(EvCtor, CustomEvCtor, target, step.kind);
          steps.push({ kind: 'ok' });
          break;
        }
      }
    } catch (error) {
      activeCalls = null;
      steps.push({ kind: 'error', name: errorNameOf(error) });
    }
  }

  return {
    phaseConstants: [EvCtor.NONE, EvCtor.CAPTURING_PHASE, EvCtor.AT_TARGET, EvCtor.BUBBLING_PHASE],
    steps,
  };
}

function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const res = runBakeEvents(h);
    observe('phaseConstants', res.phaseConstants);
    observe('steps', res.steps);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

oracleProperty<History, Expected>({
  id: 'web-events-dispatch-parity',
  owns: ['packages/core/src/web-events.js', 'packages/core/src/realm.js'],
  law: {
    statement:
      'For every sequence of EventTarget listener registrations, removals, AbortSignal aborts, Event/CustomEvent dispatches, re-dispatches, and invalid calls, BakeNative Event, CustomEvent, and EventTarget produce the exact same listener invocation order, this binding, event flags, composedPath, dispatchEvent return values, and error outcomes required by WHATWG DOM Standard §2.2–§2.9.',
    authority:
      'WHATWG DOM Standard §2.2–§2.9 Event, CustomEvent, EventTarget (pure spec state machine, with WebIDL argument validation cross-checked against Node native globalThis.Event / CustomEvent / EventTarget).',
    limits:
      'Standalone EventTarget has no DOM tree so only AT_TARGET and NONE phases occur; throwing listener isolation, legacy initEvent/initCustomEvent, and timeStamp monotonicity are covered in web-events.test.ts.',
  },
  histories: {
    arbitrary,
    states: [...STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed,
  },
  model,
  reached,
  driver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-events-dispatch-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('phaseConstants', 'web-events-dispatch-parity', valueAt(obs, 'phaseConstants'), e.phaseConstants) ??
      differs('steps', 'web-events-dispatch-parity', valueAt(obs, 'steps'), e.steps) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'ignores stopImmediatePropagation and runs remaining sibling listener',
      law: 'web-events-dispatch-parity',
      history: { constructed: 'stopPropagation allows siblings while stopImmediatePropagation halts them' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: StepOutcome[]) =>
          steps.map((s) =>
            s.kind === 'dispatch' && s.calls.length >= 2 ? { ...s, calls: [...s.calls, s.calls[0]!] } : s,
          ),
        ),
    },
    {
      name: 'ignores passive option and cancels event on preventDefault',
      law: 'web-events-dispatch-parity',
      history: { constructed: 'passive listener ignores preventDefault while active cancelable listener cancels' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: StepOutcome[]) =>
          steps.map((s, idx) =>
            idx === 2 && s.kind === 'dispatch'
              ? { ...s, returned: false, post: { ...s.post, defaultPrevented: true, returnValue: false } }
              : s,
          ),
        ),
    },
    {
      name: 'fails to throw InvalidStateError on re-entrant dispatchEvent',
      law: 'web-events-dispatch-parity',
      history: { constructed: 're-entrant dispatchEvent throws InvalidStateError DOMException' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: StepOutcome[]) =>
          steps.map((s) =>
            s.kind === 'dispatch' ? { ...s, calls: s.calls.map((c) => ({ ...c, reentrantError: null })) } : s,
          ),
        ),
    },
    {
      name: 'fails to remove listener when AbortSignal aborts mid-dispatch',
      law: 'web-events-dispatch-parity',
      history: { constructed: 'AbortSignal removes listener mid-dispatch and skips pre-aborted registration' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: StepOutcome[]) =>
          steps.map((s, idx) =>
            idx === 2 && s.kind === 'dispatch' && s.calls.length === 1
              ? { ...s, calls: [...s.calls, { ...s.calls[0]!, slot: 1 }] }
              : s,
          ),
        ),
    },
  ],
});
