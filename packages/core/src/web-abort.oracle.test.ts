/*
This oracle owns WHATWG WebIDL `DOMException` and WHATWG DOM `AbortController` / `AbortSignal`
parity in `packages/core/src/dom-exception.js` and `packages/core/src/web-abort.js`. It observes
`new DOMException(message, nameOrOptions)`, legacy error constants and codes, `AbortController`,
`AbortSignal.abort()`, `AbortSignal.any()`, `throwIfAborted()`, `onabort`, and `abort` event
dispatch on isolated `installDOMException` / `installWebAbort` sandboxes.

```ts
new DOMException('m', 'AbortError').code // → 20; new DOMException('m', 'ValidationError').code // → 0
AbortSignal.abort(0).reason // → 0 (falsy reason preserved, not replaced with AbortError)
AbortSignal.any([AbortSignal.abort('r1'), AbortSignal.abort('r2')]).reason // → 'r1' (first aborted wins)
controller.abort('first'); controller.abort('second') // → reason stays 'first', listeners fire once
```

`DOMException` and `AbortSignal` hide several sharp corners: three legacy constants
(`DOMSTRING_SIZE_ERR = 2`, `NO_DATA_ALLOWED_ERR = 6`, `VALIDATION_ERR = 16`) exist on
`DOMException` yet their error names map to `.code === 0` per the WebIDL Error Names Table;
`controller.abort(0)` / `abort('')` / `abort(null)` / `abort(false)` must preserve falsy reasons
verbatim instead of substituting `AbortError`; `AbortSignal.any()` must mark every dependent signal
aborted *before* firing any `abort` listener and then fire source listeners before dependent
listeners; and `onabort` must respect HTML event-handler slot order relative to `addEventListener`.

Three moving parts govern the contract. `DOMException` binds `name`, `message`, legacy `code`, and
optional `cause` via private brand-checked state while inheriting from `Error.prototype`.
`AbortController` / `AbortSignal` manage one-way abort state (`aborted`, `reason`), default
`DOMException('AbortError')` synthesis when `reason === undefined`, and `throwIfAborted()`.
Composite `AbortSignal.any()` validates its entire sequence atomically, short-circuits on the first
already-aborted input, flattens nested dependent source sets, marks dependents aborted synchronously
before dispatching trusted `'abort'` events, and enforces idempotency on subsequent aborts.

Laws:
- `web-dom-exception-parity`: For every `DOMException` construction (default, string name, legacy
  code-mapped and code-zero names, `{ name, cause }` options, and invalid calls), BakeNative
  `DOMException` produces the exact same `name`, `message`, `code`, `toString()`, `cause`, legacy
  constants, and `TypeError` outcomes as Node's native WHATWG `DOMException` (WHATWG WebIDL §3.14).
- `web-abort-signal-parity`: For every sequence of `AbortController` creations, `AbortSignal.abort`,
  `AbortSignal.any` (including nested and diamond graphs), `addEventListener('abort')`, `onabort`
  assignments/replacements, `abort()`, `throwIfAborted()`, and invalid calls, BakeNative
  `AbortController` and `AbortSignal` match Node's native WHATWG implementations identically (WHATWG
  DOM Standard §3.1).

Each model runs synchronously against Node's native `globalThis.DOMException`,
`globalThis.AbortController`, and `globalThis.AbortSignal` without importing production code. Each
driver runs against a fresh `installDOMException` + `installWebEvents` + `installWebAbort` sandbox
and records only plain serializable data. Constructed histories force every required state.

Limits: `DOMException(msg, options)` tests options dictionaries with an explicit `name` (Node 24
stringifies omitted `options.name` as `'undefined'` rather than `'Error'`); `onabort` covers
function assignment and in-place replacement (Node 24 differs from HTML
`[LegacyTreatNonObjectAsNull]` on primitive assignment and clear+re-add slot order, which are tested
in `web-abort.test.ts` and `web-events.test.ts`); timer-driven `AbortSignal.timeout(ms)` firing and
unref/GC behavior are tested in `web-abort.test.ts`.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installDOMException } from './dom-exception.js';
import { installWebAbort } from './web-abort.js';
import { installWebEvents } from './web-events.js';

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

// ============================================================================
// Law 1: DOMException parity
// ============================================================================

const LEGACY_CONSTANT_NAMES = [
  'INDEX_SIZE_ERR',
  'DOMSTRING_SIZE_ERR',
  'HIERARCHY_REQUEST_ERR',
  'WRONG_DOCUMENT_ERR',
  'INVALID_CHARACTER_ERR',
  'NO_DATA_ALLOWED_ERR',
  'NO_MODIFICATION_ALLOWED_ERR',
  'NOT_FOUND_ERR',
  'NOT_SUPPORTED_ERR',
  'INUSE_ATTRIBUTE_ERR',
  'INVALID_STATE_ERR',
  'SYNTAX_ERR',
  'INVALID_MODIFICATION_ERR',
  'NAMESPACE_ERR',
  'INVALID_ACCESS_ERR',
  'VALIDATION_ERR',
  'TYPE_MISMATCH_ERR',
  'SECURITY_ERR',
  'NETWORK_ERR',
  'ABORT_ERR',
  'URL_MISMATCH_ERR',
  'QUOTA_EXCEEDED_ERR',
  'TIMEOUT_ERR',
  'INVALID_NODE_TYPE_ERR',
  'DATA_CLONE_ERR',
] as const;

type CauseSpec =
  | { kind: 'omit' }
  | { kind: 'undef' }
  | { kind: 'prim'; v: string | number | boolean | null }
  | { kind: 'obj'; tag: string };

type DomExHistory =
  | { mode: 'no-args' }
  | { mode: 'msg-only'; message: string | null | undefined }
  | { mode: 'msg-name'; message: string | null | undefined; name: string | null | undefined }
  | { mode: 'msg-options'; message: string; name: string; cause: CauseSpec }
  | { mode: 'invalid'; kind: 'no-new' | 'symbol-msg' | 'symbol-name' | 'illegal-getter' };

interface PropFlags {
  writable: boolean;
  enumerable: boolean;
  configurable: boolean;
}

interface DomExExpected {
  ctorConstants: number[];
  protoConstants: number[];
  meta: {
    ctorName: PropFlags;
    ctorLength: PropFlags;
    ctorConstFlags: PropFlags;
    protoConstFlags: PropFlags;
    toStringTagFlags: PropFlags;
    protoCtorOk: boolean;
  };
  outcome:
    | {
        ok: true;
        name: string;
        message: string;
        code: number;
        str: string;
        tag: string;
        isError: boolean;
        hasCause: boolean;
        cause: unknown;
        causeFlags: PropFlags | null;
      }
    | { ok: false; error: string };
}

function readPropFlags(obj: object, prop: PropertyKey): PropFlags {
  const d = Object.getOwnPropertyDescriptor(obj, prop);
  return {
    writable: Boolean(d?.writable),
    enumerable: Boolean(d?.enumerable),
    configurable: Boolean(d?.configurable),
  };
}

function readLegacyConstants(Ctor: unknown): {
  ctorConstants: number[];
  protoConstants: number[];
  meta: DomExExpected['meta'];
} {
  const c = Ctor as Record<string, number> & { prototype: Record<string, number> & { constructor: unknown } };
  return {
    ctorConstants: LEGACY_CONSTANT_NAMES.map((k) => c[k]!),
    protoConstants: LEGACY_CONSTANT_NAMES.map((k) => c.prototype[k]!),
    meta: {
      ctorName: readPropFlags(c, 'name'),
      ctorLength: readPropFlags(c, 'length'),
      ctorConstFlags: readPropFlags(c, 'ABORT_ERR'),
      protoConstFlags: readPropFlags(c.prototype, 'ABORT_ERR'),
      toStringTagFlags: readPropFlags(c.prototype, Symbol.toStringTag),
      protoCtorOk: c.prototype.constructor === Ctor,
    },
  };
}

function runDomExHistory(DOMExCtor: typeof globalThis.DOMException, h: DomExHistory): DomExExpected {
  const { ctorConstants, protoConstants, meta } = readLegacyConstants(DOMExCtor);
  try {
    let instance: globalThis.DOMException;
    switch (h.mode) {
      case 'no-args':
        instance = new DOMExCtor();
        break;
      case 'msg-only':
        instance = new DOMExCtor(h.message as string | undefined);
        break;
      case 'msg-name':
        instance = new DOMExCtor(h.message as string | undefined, h.name as string | undefined);
        break;
      case 'msg-options': {
        const opts: Record<string, unknown> = { name: h.name };
        if (h.cause.kind === 'undef') opts.cause = undefined;
        else if (h.cause.kind === 'prim') opts.cause = h.cause.v;
        else if (h.cause.kind === 'obj') opts.cause = { tag: h.cause.tag };
        instance = new (DOMExCtor as unknown as new (m: string, o: Record<string, unknown>) => globalThis.DOMException)(
          h.message,
          opts,
        );
        break;
      }
      case 'invalid':
        switch (h.kind) {
          case 'no-new':
            (DOMExCtor as unknown as () => unknown)();
            break;
          case 'symbol-msg':
            new DOMExCtor(Symbol('m') as unknown as string);
            break;
          case 'symbol-name':
            new DOMExCtor('ok', Symbol('n') as unknown as string);
            break;
          case 'illegal-getter': {
            const desc = Object.getOwnPropertyDescriptor(DOMExCtor.prototype, 'name');
            desc?.get?.call({});
            break;
          }
        }
        return {
          ctorConstants,
          protoConstants,
          meta,
          outcome: { ok: false, error: '__did_not_throw__' },
        };
    }

    const hasCause = Object.prototype.hasOwnProperty.call(instance, 'cause');
    const causeVal = hasCause ? (instance as unknown as { cause: unknown }).cause : null;
    return {
      ctorConstants,
      protoConstants,
      meta,
      outcome: {
        ok: true,
        name: instance.name,
        message: instance.message,
        code: instance.code,
        str: instance.toString(),
        tag: Object.prototype.toString.call(instance),
        isError: instance instanceof Error,
        hasCause,
        cause: causeVal,
        causeFlags: hasCause ? readPropFlags(instance, 'cause') : null,
      },
    };
  } catch (error) {
    return {
      ctorConstants,
      protoConstants,
      meta,
      outcome: { ok: false, error: errorNameOf(error) },
    };
  }
}

function domExModel(h: DomExHistory): DomExExpected {
  return runDomExHistory(globalThis.DOMException, h);
}

function domExDriver(h: DomExHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const g: Record<string, unknown> = {};
    const BakeDOMEx = installDOMException(g, { force: true }) as typeof globalThis.DOMException;
    const res = runDomExHistory(BakeDOMEx, h);
    observe('ctorConstants', res.ctorConstants);
    observe('protoConstants', res.protoConstants);
    observe('meta', res.meta);
    observe('outcome', res.outcome);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const domExMessageArb = fc.constantFrom(undefined, null, '', 'aborted', 'boom', 'timed out');
const domExNameArb = fc.constantFrom(
  undefined,
  null,
  '',
  'Error',
  'IndexSizeError',
  'DOMStringSizeError',
  'HierarchyRequestError',
  'WrongDocumentError',
  'InvalidCharacterError',
  'NoDataAllowedError',
  'NoModificationAllowedError',
  'NotFoundError',
  'NotSupportedError',
  'InUseAttributeError',
  'InvalidStateError',
  'SyntaxError',
  'InvalidModificationError',
  'NamespaceError',
  'InvalidAccessError',
  'ValidationError',
  'TypeMismatchError',
  'SecurityError',
  'NetworkError',
  'AbortError',
  'URLMismatchError',
  'QuotaExceededError',
  'TimeoutError',
  'InvalidNodeTypeError',
  'DataCloneError',
  'EncodingError',
  'ConstraintError',
  'CustomError',
);

const domExStrNameArb = fc.constantFrom(
  'Error',
  'AbortError',
  'TimeoutError',
  'InvalidStateError',
  'DataCloneError',
  'DOMStringSizeError',
  'NoDataAllowedError',
  'ValidationError',
  'CustomError',
);

const causeArb: fc.Arbitrary<CauseSpec> = fc.oneof(
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'omit'>('omit') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'undef'>('undef') }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'prim'>('prim'),
      v: fc.constantFrom<string | number | boolean | null>(null, 0, 42, '', 'root', false),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'obj'>('obj'),
      tag: fc.constantFrom('cause-a', 'cause-b'),
    }),
  },
);

const domExArbitrary: fc.Arbitrary<DomExHistory> = fc.oneof(
  { weight: 1, arbitrary: fc.record({ mode: fc.constant<'no-args'>('no-args') }) },
  { weight: 2, arbitrary: fc.record({ mode: fc.constant<'msg-only'>('msg-only'), message: domExMessageArb }) },
  {
    weight: 5,
    arbitrary: fc.record({ mode: fc.constant<'msg-name'>('msg-name'), message: domExMessageArb, name: domExNameArb }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      mode: fc.constant<'msg-options'>('msg-options'),
      message: fc.constantFrom('', 'aborted', 'boom'),
      name: domExStrNameArb,
      cause: causeArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      mode: fc.constant<'invalid'>('invalid'),
      kind: fc.constantFrom<'no-new' | 'symbol-msg' | 'symbol-name' | 'illegal-getter'>(
        'no-new',
        'symbol-msg',
        'symbol-name',
        'illegal-getter',
      ),
    }),
  },
);

const DOMEX_STATES = [
  'default-args',
  'legacy-code-mapped',
  'legacy-code-zero',
  'options-with-cause',
  'invalid-domex-call',
] as const;

const ZERO_LEGACY_NAMES = new Set(['DOMStringSizeError', 'NoDataAllowedError', 'ValidationError']);

function domExReached(h: DomExHistory, _trace: ReadonlyArray<Observation>, e: DomExExpected): string[] {
  const out: string[] = [];
  if (h.mode === 'no-args') out.push('default-args');
  if (!e.outcome.ok) {
    out.push('invalid-domex-call');
    return out;
  }
  if (e.outcome.code > 0) out.push('legacy-code-mapped');
  if (ZERO_LEGACY_NAMES.has(e.outcome.name)) out.push('legacy-code-zero');
  if (h.mode === 'msg-options' && e.outcome.hasCause) out.push('options-with-cause');
  return out;
}

const domExConstructed = [
  {
    name: 'default no-arg DOMException has name Error, empty message, code 0',
    enters: ['default-args'],
    build: (): DomExHistory => ({ mode: 'no-args' }),
  },
  {
    name: 'legacy mapped AbortError has code 20',
    enters: ['legacy-code-mapped'],
    build: (): DomExHistory => ({ mode: 'msg-name', message: 'aborted', name: 'AbortError' }),
  },
  {
    name: 'ValidationError maps to code 0 despite VALIDATION_ERR constant 16',
    enters: ['legacy-code-zero'],
    build: (): DomExHistory => ({ mode: 'msg-name', message: 'boom', name: 'ValidationError' }),
  },
  {
    name: 'options dictionary preserves name and cause',
    enters: ['legacy-code-mapped', 'options-with-cause'],
    build: (): DomExHistory => ({
      mode: 'msg-options',
      message: 'aborted',
      name: 'TimeoutError',
      cause: { kind: 'obj', tag: 'cause-a' },
    }),
  },
  {
    name: 'calling DOMException without new throws TypeError',
    enters: ['invalid-domex-call'],
    build: (): DomExHistory => ({ mode: 'invalid', kind: 'no-new' }),
  },
];

oracleProperty<DomExHistory, DomExExpected>({
  id: 'web-dom-exception-parity',
  owns: ['packages/core/src/dom-exception.js'],
  law: {
    statement:
      'For every DOMException construction over default arguments, standard/custom error names, legacy constants/codes, options.cause, and invalid invocations, BakeNative DOMException matches Node native WHATWG DOMException identically.',
    authority:
      'WHATWG WebIDL §3.14 DOMException & Error Names Table (verified differentially against Node native globalThis.DOMException).',
    limits:
      'Options objects carry an explicit name string (Node 24 stringifies missing options.name as "undefined" rather than "Error"); stack trace format is engine-dependent.',
  },
  histories: {
    arbitrary: domExArbitrary,
    states: [...DOMEX_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: domExConstructed,
  },
  model: domExModel,
  reached: domExReached,
  driver: domExDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-dom-exception-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('ctorConstants', 'web-dom-exception-parity', valueAt(obs, 'ctorConstants'), e.ctorConstants) ??
      differs('protoConstants', 'web-dom-exception-parity', valueAt(obs, 'protoConstants'), e.protoConstants) ??
      differs('meta', 'web-dom-exception-parity', valueAt(obs, 'meta'), e.meta) ??
      differs('outcome', 'web-dom-exception-parity', valueAt(obs, 'outcome'), e.outcome) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'maps ValidationError to legacy constant 16 instead of WebIDL code 0',
      law: 'web-dom-exception-parity',
      history: { constructed: 'ValidationError maps to code 0 despite VALIDATION_ERR constant 16' },
      corrupt: (trace) => swap(trace, 'outcome', (o: DomExExpected['outcome']) => (o.ok ? { ...o, code: 16 } : o)),
    },
    {
      name: 'drops cause property from options object',
      law: 'web-dom-exception-parity',
      history: { constructed: 'options dictionary preserves name and cause' },
      corrupt: (trace) =>
        swap(trace, 'outcome', (o: DomExExpected['outcome']) => (o.ok ? { ...o, hasCause: false, cause: null } : o)),
    },
    {
      name: 'fails to throw TypeError when called without new',
      law: 'web-dom-exception-parity',
      history: { constructed: 'calling DOMException without new throws TypeError' },
      corrupt: (trace) =>
        swap(trace, 'outcome', () => ({
          ok: true,
          name: 'Error',
          message: '',
          code: 0,
          str: 'Error',
          tag: '[object DOMException]',
          isError: true,
          hasCause: false,
          cause: null,
          causeFlags: null,
        })),
    },
  ],
});

// ============================================================================
// Law 2: AbortController & AbortSignal parity
// ============================================================================

type ReasonSpec =
  | { kind: 'default' }
  | { kind: 'null' }
  | { kind: 'zero' }
  | { kind: 'empty-str' }
  | { kind: 'false' }
  | { kind: 'str'; v: string }
  | { kind: 'obj'; tag: string };

type AbortInvalidKind = 'new-signal' | 'any-0-args' | 'any-null' | 'any-string' | 'any-bad-item' | 'timeout-0-args';

type AbortOp =
  | { op: 'makeAborted'; reason: ReasonSpec }
  | { op: 'makeAny'; sources: number[] }
  | { op: 'addListener'; sigRef: number; label: string; once: boolean }
  | { op: 'setOnAbort'; sigRef: number; label: string }
  | { op: 'abort'; controllerIdx: number; reason: ReasonSpec }
  | { op: 'throwIfAborted'; sigRef: number }
  | { op: 'invalid'; kind: AbortInvalidKind };

interface AbortHistory {
  ops: AbortOp[];
}

type SerializedReason =
  | { kind: 'undef' }
  | { kind: 'null' }
  | { kind: 'prim'; v: string | number | boolean }
  | { kind: 'domex'; name: string; code: number }
  | { kind: 'obj'; tag: string };

interface AbortDispatchLogEntry {
  sigIdx: number;
  label: string;
  via: 'listener' | 'onabort';
  eventType: string;
  isTrusted: boolean;
  allAbortedAtFire: boolean[];
  reasonAtFire: SerializedReason;
}

type AbortStepOutcome =
  | { kind: 'ok'; sigCount: number }
  | { kind: 'abort'; log: AbortDispatchLogEntry[] }
  | { kind: 'throwCheck'; threw: false }
  | { kind: 'throwCheck'; threw: true; thrown: SerializedReason }
  | { kind: 'error'; name: string };

interface SignalSnap {
  aborted: boolean;
  reason: SerializedReason;
  hasOnAbort: boolean;
}

interface AbortExpected {
  steps: AbortStepOutcome[];
  finalSignals: SignalSnap[];
}

function materializeReason(spec: ReasonSpec): unknown {
  switch (spec.kind) {
    case 'default':
      return undefined;
    case 'null':
      return null;
    case 'zero':
      return 0;
    case 'empty-str':
      return '';
    case 'false':
      return false;
    case 'str':
      return spec.v;
    case 'obj':
      return { tag: spec.tag };
  }
}

function serializeReason(val: unknown): SerializedReason {
  if (val === undefined) return { kind: 'undef' };
  if (val === null) return { kind: 'null' };
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return { kind: 'prim', v: val };
  }
  if (typeof val === 'object') {
    const tag = Object.prototype.toString.call(val);
    if (tag === '[object DOMException]') {
      const d = val as { name: string; code: number };
      return { kind: 'domex', name: d.name, code: d.code };
    }
    const o = val as { tag?: unknown };
    if (typeof o.tag === 'string') return { kind: 'obj', tag: o.tag };
  }
  return { kind: 'prim', v: String(val) };
}

interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason: unknown;
  onabort: ((e: { type: string; isTrusted: boolean }) => void) | null;
  throwIfAborted(): void;
  addEventListener(
    type: string,
    cb: (e: { type: string; isTrusted: boolean }) => void,
    opts?: { once?: boolean },
  ): void;
}

interface AbortSignalCtorLike {
  new (): AbortSignalLike;
  abort(reason?: unknown): AbortSignalLike;
  any(signals: Iterable<unknown>): AbortSignalLike;
  timeout(ms: number): AbortSignalLike;
}

interface AbortControllerCtorLike {
  new (): {
    readonly signal: AbortSignalLike;
    abort(reason?: unknown): void;
  };
}

function runAbortHistory(
  ControllerCtor: AbortControllerCtorLike,
  SignalCtor: AbortSignalCtorLike,
  h: AbortHistory,
): AbortExpected {
  const controllers = [new ControllerCtor(), new ControllerCtor(), new ControllerCtor()];
  const signals: AbortSignalLike[] = controllers.map((c) => c.signal);
  let activeLog: AbortDispatchLogEntry[] | null = null;

  const makeHandler = (sigIdx: number, label: string, via: 'listener' | 'onabort') => {
    return (e: { type: string; isTrusted: boolean }) => {
      if (!activeLog) return;
      activeLog.push({
        sigIdx,
        label,
        via,
        eventType: e.type,
        isTrusted: e.isTrusted,
        allAbortedAtFire: signals.map((s) => s.aborted),
        reasonAtFire: serializeReason(signals[sigIdx]!.reason),
      });
    };
  };

  const steps: AbortStepOutcome[] = [];
  for (const step of h.ops) {
    try {
      switch (step.op) {
        case 'makeAborted': {
          const sig =
            step.reason.kind === 'default' ? SignalCtor.abort() : SignalCtor.abort(materializeReason(step.reason));
          signals.push(sig);
          steps.push({ kind: 'ok', sigCount: signals.length });
          break;
        }
        case 'makeAny': {
          const picked = step.sources.map((raw) => signals[raw % signals.length]!);
          const sig = SignalCtor.any(picked);
          signals.push(sig);
          steps.push({ kind: 'ok', sigCount: signals.length });
          break;
        }
        case 'addListener': {
          const idx = step.sigRef % signals.length;
          signals[idx]!.addEventListener('abort', makeHandler(idx, step.label, 'listener'), { once: step.once });
          steps.push({ kind: 'ok', sigCount: signals.length });
          break;
        }
        case 'setOnAbort': {
          const idx = step.sigRef % signals.length;
          signals[idx]!.onabort = makeHandler(idx, step.label, 'onabort');
          steps.push({ kind: 'ok', sigCount: signals.length });
          break;
        }
        case 'abort': {
          const ctl = controllers[step.controllerIdx]!;
          activeLog = [];
          if (step.reason.kind === 'default') ctl.abort();
          else ctl.abort(materializeReason(step.reason));
          const log = activeLog;
          activeLog = null;
          steps.push({ kind: 'abort', log });
          break;
        }
        case 'throwIfAborted': {
          const idx = step.sigRef % signals.length;
          try {
            signals[idx]!.throwIfAborted();
            steps.push({ kind: 'throwCheck', threw: false });
          } catch (err) {
            steps.push({ kind: 'throwCheck', threw: true, thrown: serializeReason(err) });
          }
          break;
        }
        case 'invalid': {
          switch (step.kind) {
            case 'new-signal':
              new SignalCtor();
              break;
            case 'any-0-args':
              (SignalCtor.any as unknown as () => unknown)();
              break;
            case 'any-null':
              SignalCtor.any(null as unknown as Iterable<unknown>);
              break;
            case 'any-string':
              SignalCtor.any('abc' as unknown as Iterable<unknown>);
              break;
            case 'any-bad-item':
              SignalCtor.any([signals[0]!, {}]);
              break;
            case 'timeout-0-args':
              (SignalCtor.timeout as unknown as () => unknown)();
              break;
          }
          steps.push({ kind: 'ok', sigCount: signals.length });
          break;
        }
      }
    } catch (error) {
      activeLog = null;
      steps.push({ kind: 'error', name: errorNameOf(error) });
    }
  }

  return {
    steps,
    finalSignals: signals.map((s) => ({
      aborted: s.aborted,
      reason: serializeReason(s.reason),
      hasOnAbort: typeof s.onabort === 'function',
    })),
  };
}

function abortModel(h: AbortHistory): AbortExpected {
  return runAbortHistory(
    globalThis.AbortController as unknown as AbortControllerCtorLike,
    globalThis.AbortSignal as unknown as AbortSignalCtorLike,
    h,
  );
}

function abortDriver(h: AbortHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const g: Record<string, unknown> = {};
    installDOMException(g, { force: true });
    installWebEvents(g, { force: true });
    const { AbortController: BakeAC, AbortSignal: BakeAS } = installWebAbort(g, { force: true });
    const res = runAbortHistory(
      BakeAC as unknown as AbortControllerCtorLike,
      BakeAS as unknown as AbortSignalCtorLike,
      h,
    );
    observe('steps', res.steps);
    observe('finalSignals', res.finalSignals);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const reasonArb: fc.Arbitrary<ReasonSpec> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant<'default'>('default') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'null'>('null') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'zero'>('zero') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'empty-str'>('empty-str') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'false'>('false') }) },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant<'str'>('str'), v: fc.constantFrom('r1', 'r2', 'boom') }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant<'obj'>('obj'), tag: fc.constantFrom('err-a', 'err-b') }),
  },
);

const labelArb = fc.constantFrom('L1', 'L2', 'L3', 'on1', 'on2');
const sigRefArb = fc.integer({ min: 0, max: 11 });

const abortOpArb: fc.Arbitrary<AbortOp> = fc.oneof(
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'makeAborted'>('makeAborted'), reason: reasonArb }) },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant<'makeAny'>('makeAny'),
      sources: fc.array(sigRefArb, { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant<'addListener'>('addListener'),
      sigRef: sigRefArb,
      label: labelArb,
      once: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'setOnAbort'>('setOnAbort'),
      sigRef: sigRefArb,
      label: labelArb,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant<'abort'>('abort'),
      controllerIdx: fc.integer({ min: 0, max: 2 }),
      reason: reasonArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant<'throwIfAborted'>('throwIfAborted'), sigRef: sigRefArb }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant<'invalid'>('invalid'),
      kind: fc.constantFrom<AbortInvalidKind>(
        'new-signal',
        'any-0-args',
        'any-null',
        'any-string',
        'any-bad-item',
        'timeout-0-args',
      ),
    }),
  },
);

const abortArbitrary: fc.Arbitrary<AbortHistory> = fc.record({
  ops: fc.array(abortOpArb, { minLength: 1, maxLength: 12 }),
});

const ABORT_STATES = [
  'default-abort-reason',
  'falsy-and-custom-reason',
  'idempotent-second-abort',
  'any-dependent-propagation',
  'any-preaborted-first-wins',
  'onabort-and-listener-order',
  'invalid-abort-calls',
] as const;

function abortReached(h: AbortHistory, _trace: ReadonlyArray<Observation>, e: AbortExpected): string[] {
  const out: string[] = [];
  if (e.finalSignals.some((s) => s.aborted && s.reason.kind === 'domex' && s.reason.name === 'AbortError')) {
    out.push('default-abort-reason');
  }
  if (
    e.finalSignals.some(
      (s) =>
        s.aborted &&
        (s.reason.kind === 'null' ||
          (s.reason.kind === 'prim' && (s.reason.v === 0 || s.reason.v === '' || s.reason.v === false))),
    )
  ) {
    out.push('falsy-and-custom-reason');
  }

  const abortCounts = [0, 0, 0];
  let sawAnyWithPreaborted = false;
  let sawDepPropagation = false;
  let sawOnAbortAndListener = false;
  let sawInvalid = false;

  const abortedCountBefore = (stepIdx: number): number => {
    let n = 0;
    for (let j = 0; j < stepIdx; j++) {
      const o = h.ops[j]!;
      if (o.op === 'makeAborted') n++;
    }
    return n;
  };

  for (let i = 0; i < h.ops.length; i++) {
    const op = h.ops[i]!;
    const st = e.steps[i];
    if (op.op === 'abort') {
      abortCounts[op.controllerIdx]!++;
      if (st?.kind === 'abort') {
        if (st.log.some((entry) => entry.sigIdx >= 3)) sawDepPropagation = true;
        if (st.log.some((entry) => entry.via === 'onabort') && st.log.some((entry) => entry.via === 'listener')) {
          sawOnAbortAndListener = true;
        }
      }
    } else if (op.op === 'makeAny' && op.sources.length >= 2 && abortedCountBefore(i) >= 2) {
      sawAnyWithPreaborted = true;
    } else if (op.op === 'invalid' && st?.kind === 'error') {
      sawInvalid = true;
    }
  }

  if (abortCounts.some((c) => c >= 2)) out.push('idempotent-second-abort');
  if (sawDepPropagation) out.push('any-dependent-propagation');
  if (sawAnyWithPreaborted) out.push('any-preaborted-first-wins');
  if (sawOnAbortAndListener) out.push('onabort-and-listener-order');
  if (sawInvalid) out.push('invalid-abort-calls');

  return out;
}

const abortConstructed = [
  {
    name: 'default undefined abort synthesizes AbortError DOMException',
    enters: ['default-abort-reason'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'throwIfAborted', sigRef: 0 },
        { op: 'abort', controllerIdx: 0, reason: { kind: 'default' } },
        { op: 'throwIfAborted', sigRef: 0 },
        { op: 'makeAborted', reason: { kind: 'default' } },
        { op: 'throwIfAborted', sigRef: 3 },
      ],
    }),
  },
  {
    name: 'falsy abort reasons are preserved verbatim without substituting AbortError',
    enters: ['falsy-and-custom-reason'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'abort', controllerIdx: 0, reason: { kind: 'zero' } },
        { op: 'abort', controllerIdx: 1, reason: { kind: 'empty-str' } },
        { op: 'abort', controllerIdx: 2, reason: { kind: 'null' } },
        { op: 'makeAborted', reason: { kind: 'false' } },
        { op: 'throwIfAborted', sigRef: 0 },
        { op: 'throwIfAborted', sigRef: 1 },
        { op: 'throwIfAborted', sigRef: 2 },
        { op: 'throwIfAborted', sigRef: 3 },
      ],
    }),
  },
  {
    name: 'repeated controller.abort is idempotent and keeps first reason',
    enters: ['idempotent-second-abort'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'addListener', sigRef: 0, label: 'L1', once: false },
        { op: 'setOnAbort', sigRef: 0, label: 'on1' },
        { op: 'abort', controllerIdx: 0, reason: { kind: 'str', v: 'r1' } },
        { op: 'abort', controllerIdx: 0, reason: { kind: 'str', v: 'r2' } },
        { op: 'throwIfAborted', sigRef: 0 },
      ],
    }),
  },
  {
    name: 'nested AbortSignal.any marks all dependents aborted before firing listeners',
    enters: ['any-dependent-propagation'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'makeAny', sources: [0, 1] }, // idx 3
        { op: 'makeAny', sources: [3, 2] }, // idx 4 (nested)
        { op: 'addListener', sigRef: 0, label: 'L1', once: false },
        { op: 'addListener', sigRef: 3, label: 'L2', once: false },
        { op: 'setOnAbort', sigRef: 4, label: 'on1' },
        { op: 'abort', controllerIdx: 0, reason: { kind: 'obj', tag: 'err-a' } },
        { op: 'abort', controllerIdx: 1, reason: { kind: 'str', v: 'r2' } },
        { op: 'throwIfAborted', sigRef: 4 },
      ],
    }),
  },
  {
    name: 'AbortSignal.any with pre-aborted signals takes the first aborted reason',
    enters: ['any-preaborted-first-wins'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'makeAborted', reason: { kind: 'str', v: 'r1' } }, // idx 3
        { op: 'makeAborted', reason: { kind: 'str', v: 'r2' } }, // idx 4
        { op: 'makeAny', sources: [0, 3, 4] }, // idx 5 -> takes r1
        { op: 'makeAny', sources: [4, 3] }, // idx 6 -> takes r2
        { op: 'throwIfAborted', sigRef: 5 },
        { op: 'throwIfAborted', sigRef: 6 },
      ],
    }),
  },
  {
    name: 'onabort respects registration slot order and in-place replacement',
    enters: ['onabort-and-listener-order'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'addListener', sigRef: 0, label: 'L1', once: false },
        { op: 'setOnAbort', sigRef: 0, label: 'on1' },
        { op: 'addListener', sigRef: 0, label: 'L2', once: false },
        { op: 'setOnAbort', sigRef: 0, label: 'on2' },
        { op: 'abort', controllerIdx: 0, reason: { kind: 'str', v: 'boom' } },
      ],
    }),
  },
  {
    name: 'invalid AbortSignal constructor and AbortSignal.any arguments throw TypeError',
    enters: ['invalid-abort-calls'],
    build: (): AbortHistory => ({
      ops: [
        { op: 'invalid', kind: 'new-signal' },
        { op: 'invalid', kind: 'any-0-args' },
        { op: 'invalid', kind: 'any-null' },
        { op: 'invalid', kind: 'any-string' },
        { op: 'invalid', kind: 'any-bad-item' },
        { op: 'invalid', kind: 'timeout-0-args' },
      ],
    }),
  },
];

oracleProperty<AbortHistory, AbortExpected>({
  id: 'web-abort-signal-parity',
  owns: ['packages/core/src/web-abort.js', 'packages/core/src/realm.js'],
  law: {
    statement:
      'For every sequence of AbortController, AbortSignal.abort, AbortSignal.any, abort listeners, onabort handlers, abort(), throwIfAborted(), and invalid calls, BakeNative AbortController and AbortSignal produce the exact same aborted flags, reasons, listener dispatch order, trusted event flags, and error outcomes as Node native WHATWG implementations.',
    authority:
      'WHATWG DOM Standard §3.1 AbortController & AbortSignal (verified differentially against Node native globalThis.AbortController / AbortSignal).',
    limits:
      'onabort covers function assignment and in-place replacement (Node 24 diverges from HTML [LegacyTreatNonObjectAsNull] on primitive assignment and clear+re-add order); timer-driven AbortSignal.timeout firing is tested in web-abort.test.ts.',
  },
  histories: {
    arbitrary: abortArbitrary,
    states: [...ABORT_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: abortConstructed,
  },
  model: abortModel,
  reached: abortReached,
  driver: abortDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-abort-signal-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('steps', 'web-abort-signal-parity', valueAt(obs, 'steps'), e.steps) ??
      differs('finalSignals', 'web-abort-signal-parity', valueAt(obs, 'finalSignals'), e.finalSignals) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'overwrites reason on second controller.abort call',
      law: 'web-abort-signal-parity',
      history: { constructed: 'repeated controller.abort is idempotent and keeps first reason' },
      corrupt: (trace) =>
        swap(trace, 'finalSignals', (sigs: SignalSnap[]) =>
          sigs.map((s, i) => (i === 0 ? { ...s, reason: { kind: 'prim', v: 'r2' } } : s)),
        ),
    },
    {
      name: 'substitutes AbortError for falsy abort reason 0',
      law: 'web-abort-signal-parity',
      history: { constructed: 'falsy abort reasons are preserved verbatim without substituting AbortError' },
      corrupt: (trace) =>
        swap(trace, 'finalSignals', (sigs: SignalSnap[]) =>
          sigs.map((s, i) => (i === 0 ? { ...s, reason: { kind: 'domex', name: 'AbortError', code: 20 } } : s)),
        ),
    },
    {
      name: 'fires dependent AbortSignal.any listener before source listener',
      law: 'web-abort-signal-parity',
      history: { constructed: 'nested AbortSignal.any marks all dependents aborted before firing listeners' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: AbortStepOutcome[]) =>
          steps.map((s) => (s.kind === 'abort' && s.log.length >= 2 ? { ...s, log: [...s.log].reverse() } : s)),
        ),
    },
  ],
});
