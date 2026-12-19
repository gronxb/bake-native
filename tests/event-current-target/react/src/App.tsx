import { CUSTOM_TYPE } from '@bake-native/core/host';
import { Text, View, TextInput, Switch, ScrollView } from '@bake-native/react';
import { Picker } from '@bake-native/react/ui';
import { useEffect, useRef, useState } from 'react';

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
    // Browsers may drain microtasks between native listeners, before dispatch finishes.
    const afterDispatch = WEB ? setTimeout : queueMicrotask;
    afterDispatch(() => {
      const result = during !== 'ok' ? during : e.currentTarget === null ? 'ok' : 'currentTarget stays after dispatch';
      setChecks((c) => (c[name] === '-' || c[name] === 'ok' ? { ...c, [name]: result } : c));
    });
  };

  const [checked, setChecked] = useState(false);
  const [selected, setSelected] = useState('a');
  // Switch and Picker pass only the new value. Observe their actual change event
  // at the control while it is being dispatched, before currentTarget is cleared.
  useEffect(() => {
    if (!WEB) return;
    const root = document.getElementById('event-form');
    const check = root?.querySelector('[data-testid="check"]');
    const pick = root?.querySelector('select');
    pick?.setAttribute('data-testid', 'select');
    const change = (e: globalThis.Event) => record('change', e, { field: 'checked' });
    const select = (e: globalThis.Event) => record('select', e, { field: 'value' });
    check?.addEventListener('change', change);
    pick?.addEventListener('change', select);
    return () => {
      check?.removeEventListener('change', change);
      pick?.removeEventListener('change', select);
    };
  }, []);

  return (
    <View className="page">
      <bake-container
        ref={form}
        id="event-form"
        data-testid="form"
        className="form"
        onFocus={(e) => {
          if (e.target === field.current) record('focus-parent', e, { current: form.current, target: field.current });
        }}
        onKeyDown={(e) => {
          if (e.target === field.current) record('key-parent', e, { current: form.current, target: field.current });
        }}
      >
        {WEB ? (
          <>
            <TextInput
              ref={field}
              className="field"
              testID="field"
              accessibilityLabel="Field"
              placeholder="Type here"
              onChange={(e) => record('input', e as Event, { field: 'value' })}
              onFocus={(e) => record('focus', e as Event, { current: field.current, target: field.current })}
              onKeyDown={(e) =>
                record('key', e as unknown as Event, { current: field.current, target: field.current, field: 'value' })
              }
            />
            <Switch
              testID="check"
              accessibilityLabel="Check"
              role="checkbox"
              value={checked}
              onValueChange={setChecked}
            />
            <Picker accessibilityLabel="Pick" selectedValue={selected} onValueChange={setSelected}>
              <Picker.Item label="Apple" value="a" />
              <Picker.Item label="Banana" value="b" />
            </Picker>
          </>
        ) : (
          <>
            <bake-textinput
              ref={field}
              className="field"
              data-testid="field"
              aria-label="Field"
              placeholder="Type here"
              onInput={(e) => record('input', e, { field: 'value' })}
              onFocus={(e) => record('focus', e, { current: field.current, target: field.current })}
              onKeyDown={(e) => record('key', e, { current: field.current, target: field.current, field: 'value' })}
            />
            <bake-textinput
              className="field"
              data-testid="commit"
              aria-label="Commit"
              placeholder="Return commits"
              onSubmit={(e) => record('submit', e, { field: 'value' })}
            />
            <bake-switch
              data-testid="check"
              aria-label="Check"
              onChange={(e) => record('change', e, { field: 'checked' })}
            />
            <bake-custom
              customTypeId={CUSTOM_TYPE.Select}
              data-testid="select"
              aria-label="Pick"
              value={selected}
              onChange={(e) => {
                record('select', e, { field: 'value' });
                setSelected(e.target.value);
              }}
            >
              <bake-text data-value="a">Apple</bake-text>
              <bake-text data-value="b">Banana</bake-text>
            </bake-custom>
          </>
        )}
      </bake-container>
      <ScrollView className="list" testID="list" onScroll={(e) => record('scroll', e as Event, { field: 'scrollTop' })}>
        {ROWS.map((r) => (
          <Text className="row" key={r}>
            {'Row ' + r}
          </Text>
        ))}
      </ScrollView>
      <bake-container
        ref={pointerParent}
        className="pointer-parent"
        data-testid="pointer-parent"
        onClick={(e) => record('pointer-click-parent', e, { current: pointerParent.current })}
      >
        <bake-container
          ref={pointerChild}
          className="pointer-child"
          data-testid="pointer-child"
          onPointerDown={(e) =>
            record('pointer-down', e, { current: pointerChild.current, target: pointerChild.current })
          }
          onPointerUp={(e) => record('pointer-up', e, { current: pointerChild.current, target: pointerChild.current })}
        >
          Tap pointer child
        </bake-container>
      </bake-container>
      <View className="checks">
        {NAMES.map((n) => (
          <Text className="check" key={n} testID={'check-' + n}>
            {n + ' ' + checks[n]}
          </Text>
        ))}
      </View>
    </View>
  );
}
