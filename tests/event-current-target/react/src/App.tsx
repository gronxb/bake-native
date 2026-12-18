import { useRef, useState } from 'react';

// Each handler checks the event it gets: while it runs, `currentTarget` is the element whose
// handler it is (the target itself, or an ancestor the event reached), and once dispatch is over
// it is null, as in the DOM and React DOM. A check shows "<name> ok" or what was wrong; a failure
// stays. event-current-target.test.ts drives the native bundle; tests/e2e/scenarios/event-targets
// drives the app on each host.
const WEB = import.meta.env.BAKE_TARGET === 'web';
// `submit` is a native text field's commit (Return) when it has no onChange; the web has no such
// event on a field.
const NAMES = [
  'input',
  'change',
  'select',
  'scroll',
  'focus',
  'focus-parent',
  'key',
  'key-parent',
  'pointer-down',
  'pointer-up',
  'pointer-click-parent',
  ...(WEB ? [] : ['submit']),
];
const ROWS = Array.from({ length: 12 }, (_, i) => i + 1);

type Event = { currentTarget: any; target: any };
type Expect = { current?: unknown; target?: unknown; field?: 'value' | 'checked' | 'scrollTop' };

/** What is wrong with `e` while its handler runs, or 'ok'. */
function judge(e: Event, expect: Expect): string {
  const current = e.currentTarget;
  if (current == null) return 'no currentTarget';
  if (expect.current !== undefined && current !== expect.current) return 'currentTarget is not the handler element';
  if (expect.current === undefined && current !== e.target) return 'currentTarget is not the target';
  if (expect.target !== undefined && e.target !== expect.target)
    return 'target is not the element the event happened on';
  const field = expect.field;
  const type = field === 'checked' ? 'boolean' : field === 'scrollTop' ? 'number' : 'string';
  if (field && typeof current[field] !== type) return `currentTarget.${field} is ${typeof current[field]}`;
  return 'ok';
}

export default function App() {
  const [checks, setChecks] = useState<Record<string, string>>(() => Object.fromEntries(NAMES.map((n) => [n, '-'])));
  const form = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const pointerParent = useRef<HTMLDivElement>(null);
  const pointerChild = useRef<HTMLDivElement>(null);
  const record = (name: string, e: Event, expect: Expect) => {
    const during = judge(e, expect);
    // After dispatch (this microtask runs once the host's event call has returned).
    queueMicrotask(() => {
      const result = during !== 'ok' ? during : e.currentTarget === null ? 'ok' : 'currentTarget stays after dispatch';
      setChecks((c) => (c[name] === '-' || c[name] === 'ok' ? { ...c, [name]: result } : c));
    });
  };

  return (
    <main className="page">
      <div
        ref={form}
        data-testid="form"
        className="form"
        onFocus={(e) => {
          if (e.target === field.current) record('focus-parent', e, { current: form.current, target: field.current });
        }}
        onKeyDown={(e) => {
          if (e.target === field.current) record('key-parent', e, { current: form.current, target: field.current });
        }}
      >
        <input
          ref={field}
          className="field"
          data-testid="field"
          aria-label="Field"
          placeholder="Type here"
          onInput={(e) => record('input', e, { field: 'value' })}
          onFocus={(e) => record('focus', e, { current: field.current, target: field.current })}
          onKeyDown={(e) => record('key', e, { current: field.current, target: field.current, field: 'value' })}
        />
        {WEB ? null : (
          <input
            className="field"
            data-testid="commit"
            aria-label="Commit"
            placeholder="Return commits"
            onSubmit={(e) => record('submit', e, { field: 'value' })}
          />
        )}
        <input
          type="checkbox"
          data-testid="check"
          aria-label="Check"
          onChange={(e) => record('change', e, { field: 'checked' })}
        />
        <select
          data-testid="select"
          aria-label="Pick"
          defaultValue="a"
          onChange={(e) => record('select', e, { field: 'value' })}
        >
          <option value="a">Apple</option>
          <option value="b">Banana</option>
        </select>
      </div>
      <section className="list" data-testid="list" onScroll={(e) => record('scroll', e, { field: 'scrollTop' })}>
        {ROWS.map((r) => (
          <div className="row" key={r}>
            {'Row ' + r}
          </div>
        ))}
      </section>
      <div
        ref={pointerParent}
        className="pointer-parent"
        data-testid="pointer-parent"
        onClick={(e) => record('pointer-click-parent', e, { current: pointerParent.current })}
      >
        <div
          ref={pointerChild}
          className="pointer-child"
          data-testid="pointer-child"
          onPointerDown={(e) =>
            record('pointer-down', e, { current: pointerChild.current, target: pointerChild.current })
          }
          onPointerUp={(e) => record('pointer-up', e, { current: pointerChild.current, target: pointerChild.current })}
        >
          Tap pointer child
        </div>
      </div>
      <div className="checks">
        {NAMES.map((n) => (
          <p className="check" key={n} data-testid={'check-' + n}>
            {n + ' ' + checks[n]}
          </p>
        ))}
      </div>
    </main>
  );
}
