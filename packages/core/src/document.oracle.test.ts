/**
 * Native document listener registration and Web overlay presses belong to the
 * mounting root. Check visibility.js and web-overlay.js at registration, each
 * host notification, disposal and each release.
 *
 * document.addEventListener('visibilitychange', f) // only this root calls f
 * document.addEventListener('pointerdown', f) // document-event or TypeError
 * <Modal visible onPressOutside={f}/> // releasing in another root cannot call f
 *
 * Two roots can both see pointer 1. Replacing one show invalidates its own
 * contact, even when the same element returns. The other contact must survive.
 * W2 J1 requires that for every native document listener attempt only visibility
 * succeeds and neither root gains pointer handlers. W2 J2 requires that for
 * every pair of mounted roots, changes to one preserve the other's active show,
 * listeners and callback trace. Enumerate both directions and each interruption.
 * The input supplies the hit element. Browser geometry is exercised in E2E.
 */
import { oracleProperty, differs, pass, type Observation } from '@tanstack/oracles';
import { parseAst } from 'vite';
import { documentEventIssues } from '../../compiler/src/fail-closed/globals-rules.ts';
import { installVisibility, VISIBILITY_EVENT } from './visibility.js';
import { createSignalSession } from './signal/signal-driver.js';
import { createMockHost } from './signal/mock-host.js';
import { syncOverlay } from './web-overlay.js';

const check = (law: string) => (_: unknown, trace: readonly Observation[], expected: unknown) =>
  differs('result', law, trace[0]?.value, expected) ?? pass;
function wrong(law: string, enumerated: number, name: string, value: unknown) {
  return {
    law,
    name,
    history: { enumerated },
    corrupt: (trace: readonly Observation[]) => trace.map((o) => ({ ...o, value })),
  };
}

function mount() {
  const session = createSignalSession(createMockHost());
  const hosts = new Map();
  const doc = installVisibility({}, hosts, session);
  return {
    session,
    doc,
    send(state: string) {
      for (const fn of hosts.get(VISIBILITY_EVENT) ?? []) fn(state);
    },
  };
}
const diagnostic = (message: string) => message.includes('onPressOutside') && message.includes('onRequestClose');
oracleProperty<{ type: string; method: 'addEventListener' | 'removeEventListener' }, unknown>({
  id: 'J1',
  owns: ['packages/core/src/visibility.js', 'packages/compiler/src/fail-closed/globals-rules.ts#documentEventIssues'],
  law: {
    statement:
      'For every document listener attempt only visibilitychange succeeds, with no root pointer mask and actionable compiler and runtime errors.',
    authority: 'BakeNative W2 J1, native document-event contract',
    limits: 'Literal and dynamic names, both methods, and two simultaneous Signal roots.',
  },
  histories: ['pointerdown', 'visibilitychange', 'pointerup', 'click', '', 'VisibilityChange'].flatMap((type) =>
    (['addEventListener', 'removeEventListener'] as const).map((method) => ({ type, method })),
  ),
  model: ({ type }) =>
    type === 'visibilitychange' ? [[], 'ok', 0, 0] : [[['document-event', true]], 'TypeError', 0, 0],
  driver({ type, method }, observe) {
    const a = mount(),
      b = mount();
    const fn = () => {};
    try {
      const code = 'globalThis.__bakeDocument.' + method + '(' + JSON.stringify(type) + ', f)';
      const issues = documentEventIssues(parseAst(code), () => false);
      let result = 'ok';
      try {
        a.doc[method](type, fn);
      } catch (e) {
        result = e instanceof TypeError && diagnostic(e.message) ? 'TypeError' : String(e);
      }
      observe('result', [
        issues.map((i) => [
          i.id,
          diagnostic(i.message) && i.start === code.indexOf('(') + 1 && i.subject === 'document:' + type,
        ]),
        result,
        ...[a, b].map((r) => r.session.getHandle(0).handlers & 128),
      ]);
    } catch (e) {
      observe('result', String(e));
    } finally {
      try {
        a.doc.removeEventListener(type, fn);
      } catch {}
      a.session.dispose();
      b.session.dispose();
    }
  },
  check: check('J1'),
  calibrations: [
    wrong('J1', 0, 'literal accepted', [[], 'TypeError', 0, 0]),
    wrong('J1', 0, 'dynamic accepted', [[['document-event', true]], 'ok', 0, 0]),
    wrong('J1', 0, 'both roots subscribed', [[['document-event', true]], 'TypeError', 128, 128]),
  ],
});

// Two containers in a single document. The browser supplies one hit for each event.
function page() {
  let target: object;
  const doc = Object.assign(new EventTarget(), {
    defaultView: {
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
    },
    activeElement: null,
    elementFromPoint: () => target,
    head: { append() {} },
    createElement: () => ({ remove() {} }),
    documentElement: { toggleAttribute() {} },
    body: { querySelectorAll: () => [] },
  });
  return (id: number, trace: string[]) => {
    const root = Object.assign(new EventTarget(), {
      ownerDocument: doc,
      toggleAttribute() {},
      querySelectorAll: () => [],
      parentElement: doc.body,
    });
    const el = { ownerDocument: doc, style: {}, parentElement: root, closest: () => root, contains: () => false };
    const show = (level: number) =>
      syncOverlay(el, { level, trapFocus: false, passThrough: false, onPressOutside: () => trace.push('tap' + id) });
    const press = (type: string) => {
      target = el;
      const event = () =>
        Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: 1, clientX: id, clientY: 1 });
      root.dispatchEvent(event());
      doc.dispatchEvent(event());
    };
    return { show, hide: () => syncOverlay(el, null), press };
  };
}
oracleProperty<{ first: number; action: string }, unknown>({
  id: 'J2',
  work: { ratio: 1 },
  owns: ['packages/core/src/visibility.js', 'packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every pair of roots, disposing, hiding, reordering or pressing one preserves the other’s visibility, listener, live show and callback trace.',
    authority: 'BakeNative W2 J2, root-bound visibility and outside presses',
    limits: 'Two concurrent primary contacts in separate mounting containers, one host event channel per native root.',
  },
  histories: [0, 1].flatMap((first) =>
    ['replace', 'dispose', 'reorder', 'hide', 'tap'].map((action) => ({ first, action })),
  ),
  model({ first, action }) {
    const other = 1 - first;
    return [
      'hidden' + first,
      ...(['tap', 'reorder'].includes(action) ? ['tap' + first] : []),
      'tap' + other,
      'hidden' + other,
      ...(action === 'dispose' ? [] : ['visible' + first]),
    ];
  },
  driver({ first, action }, observe) {
    const trace: string[] = [];
    const container = page();
    const roots = [0, 1].map((id) => {
      const native = mount();
      native.doc.addEventListener('visibilitychange', () => trace.push(native.doc.visibilityState + id));
      return { ...native, ...container(id, trace) };
    });
    const a = roots[first],
      b = roots[1 - first];
    try {
      a.show(0);
      b.show(0);
      b.press('pointerdown');
      a.press('pointerdown');
      a.send('hidden');
      if (action === 'reorder') a.show(2);
      if (action === 'hide' || action === 'replace' || action === 'dispose') a.hide();
      if (action === 'replace') a.show(0);
      if (action === 'dispose') a.session.dispose();
      a.press('pointerup');
      b.press('pointerup');
      b.send('hidden');
      a.send('visible');
      observe('result', trace);
    } catch (e) {
      observe('result', String(e));
    } finally {
      for (const r of roots) {
        r.hide();
        r.session.dispose();
      }
    }
  },
  check: check('J2'),
  calibrations: [
    wrong('J2', 0, 'stale show', ['hidden0', 'tap0', 'tap1', 'hidden1', 'visible0']),
    wrong('J2', 1, 'teardown clears sibling', ['hidden0']),
    wrong('J2', 4, 'shared press', ['hidden0', 'tap0', 'hidden1', 'visible0']),
    wrong('J2', 4, 'visibility leaked', ['hidden0', 'hidden1', 'tap0', 'tap1', 'visible0']),
  ],
});

// Capture and bubble registrations on the same root have distinct lifetimes.
// The pre-existing host subscriber must survive installation and disposal.
oracleProperty<{ capture: boolean; session: boolean; clock: boolean }, unknown>({
  id: 'J1 visibility lifecycle',
  owns: ['packages/core/src/visibility.js'],
  law: {
    statement:
      'For every visibilitychange registration, only matching capture removal, abort or root disposal ends delivery of changes for this document.',
    authority: 'W2 J1 and J2, visibility.test.ts and listener-signal.test.ts',
    limits: 'The host supplies the clock and an optional error reporter.',
  },
  histories: [true, false].flatMap((capture) =>
    [true, false].flatMap((session) => [true, false].map((clock) => ({ capture, session, clock }))),
  ),
  model({ session, clock }) {
    return [
      true,
      false,
      true,
      true,
      'visible',
      false,
      ['visibilitychange', true, true, true, true, true, false, false, 2, clock ? 12 : 0],
      true,
      clock ? 4 : 0,
      clock ? 1 : 0,
      session ? 0 : 1,
      Number(clock) + Number(!session),
      session ? 'hidden' : 'visible',
      session ? 0 : 1,
    ];
  },
  driver({ capture, session, clock }, observe) {
    const trace: unknown[] = [];
    const owner = createSignalSession(createMockHost());
    try {
      let errors = 0,
        prior = 0,
        attached = 0;
      const g = clock ? { performance: { now: () => 12 }, console: { error: () => errors++ } } : {};
      if (clock) Object.defineProperty(g, '__bakeDocument', { enumerable: true, configurable: true });
      const hosts = new Map();
      if (clock) hosts.set(VISIBILITY_EVENT, new Set([() => prior++]));
      const doc = installVisibility(g, hosts, session ? owner : undefined);
      const descriptor = Object.getOwnPropertyDescriptor(g, '__bakeDocument');
      trace.push(
        descriptor?.value === doc,
        descriptor?.enumerable,
        descriptor?.writable,
        descriptor?.configurable,
        doc.visibilityState,
        doc.hidden,
      );
      let last: any;
      const report = (e: any) => {
        last = e;
        e.preventDefault();
        e.stopPropagation();
        trace.push([
          e.type,
          e.target === doc,
          e.currentTarget === doc,
          doc.hidden,
          e.bubbles,
          doc.visibilityState === 'hidden',
          e.cancelable,
          e.defaultPrevented,
          e.eventPhase,
          e.timeStamp,
        ]);
      };
      const signal = new AbortController().signal;
      const attach = signal.addEventListener.bind(signal);
      signal.addEventListener = (...args: Parameters<typeof attach>) => {
        attached++;
        attach(...args);
      };
      const detach = signal.removeEventListener.bind(signal);
      signal.removeEventListener = (...args: Parameters<typeof detach>) => {
        attached--;
        detach(...args);
      };
      doc.addEventListener('visibilitychange', report, true);
      doc.addEventListener('visibilitychange', report, { capture: false });
      doc.removeEventListener('visibilitychange', report, capture);
      doc.addEventListener(
        'visibilitychange',
        () => {
          throw new Error('listener');
        },
        { once: true },
      );
      doc.addEventListener('visibilitychange', (e: any) => e.stopImmediatePropagation(), { signal });
      doc.addEventListener('visibilitychange', () => trace.push('late'));
      const entries = hosts.get(VISIBILITY_EVENT)!;
      const send = (state: string) => {
        for (const fn of entries) fn(state);
      };
      send('visible');
      send('invalid');
      send('hidden');
      send('hidden');
      trace.push(last?.currentTarget === null, prior, errors);
      doc.removeEventListener('visibilitychange', report, { capture: !capture });
      owner.dispose();
      trace.push(attached, entries.size);
      send('visible');
      trace.push(doc.visibilityState, Number(!doc.hidden));
      observe('result', trace);
    } catch (e) {
      observe('result', String(e));
    } finally {
      owner.dispose();
    }
  },
  check: check('J1 visibility lifecycle'),
  calibrations: [wrong('J1 visibility lifecycle', 0, 'late event after disposal', ['visible', 'hidden', 'visible'])],
});

// A dynamic name has its check at registration. A dead branch and a ref
// listener have no native document registration to diagnose.
oracleProperty<string, unknown>({
  id: 'J1 boundaries',
  owns: ['packages/compiler/src/fail-closed/globals-rules.ts#documentEventIssues'],
  law: {
    statement:
      'For every live native document listener only supported literal names compile, with runtime checks for dynamic names.',
    authority: 'W2 J1 and document-event',
    limits: 'Rewritten calls, with dead code supplied by the compiler.',
  },
  histories: [
    'globalThis.__bakeDocument.addEventListener(name, f)',
    'ref.addEventListener("pointerdown", f)',
    'other.__bakeDocument.removeEventListener("pointerdown", f)',
    'globalThis.other.addEventListener("pointerdown",f)',
    'globalThis.__bakeDocument.dispatchEvent("pointerdown")',
    'f("pointerdown")',
    'dead();globalThis.__bakeDocument.addEventListener("pointerdown", f)',
  ],
  model: () => [],
  driver(code, observe) {
    try {
      observe(
        'result',
        documentEventIssues(parseAst(code), (pos) => pos > 0),
      );
    } catch (e) {
      observe('result', String(e));
    }
  },
  check: check('J1 boundaries'),
  calibrations: [wrong('J1 boundaries', 0, 'diagnostic for dynamic name', ['document-event'])],
});
