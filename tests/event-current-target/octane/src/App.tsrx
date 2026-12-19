import { CUSTOM_TYPE } from '@bake-native/core/host';
import { Text, View, TextInput, Switch, ScrollView } from '@bake-native/octane';
import { Picker } from '@bake-native/octane/ui';
import { useEffect, useState } from 'octane';

// The Octane version of ../app/src/App.tsx: each handler checks that `currentTarget` is the
// element whose handler runs (the target, or the ancestor a focus or key event reached) and that
// it is null once dispatch is over. event-current-target.test.ts drives the native bundle.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const NAMES = ['input', 'change', 'select', 'scroll', ...(WEB ? [] : ['submit']), 'focus-parent', 'key-parent'];
const ROWS = Array.from({ length: 12 }, (_, i) => i + 1);

function judge(e, field, parent) {
  const current = e.currentTarget;
  if (current == null) return 'no currentTarget';
  if (parent ? current === e.target : current !== e.target) return parent ? 'currentTarget is the target' : 'currentTarget is not the target';
  const type = field === 'checked' ? 'boolean' : field === 'scrollTop' ? 'number' : 'string';
  if (field && typeof current[field] !== type) return 'currentTarget.' + field + ' is ' + typeof current[field];
  return 'ok';
}

export function App() @{
  const [checks, setChecks] = useState(() => Object.fromEntries(NAMES.map((n) => [n, '-'])));
  const record = (name, e, field, parent) => {
    const during = judge(e, field, parent);
    queueMicrotask(() => {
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
    const field = root?.querySelector('[data-testid="field"]');
    const input = (e) => record('input', e, 'value', false);
    field?.addEventListener('input', input);
    const check = root?.querySelector('[data-testid="check"]');
    const pick = root?.querySelector('select');
    pick?.setAttribute('data-testid', 'select');
    const change = (e) => record('change', e, 'checked', false);
    const select = (e) => record('select', e, 'value', false);
    check?.addEventListener('change', change);
    pick?.addEventListener('change', select);
    return () => {
      field?.removeEventListener('input', input);
      check?.removeEventListener('change', change);
      pick?.removeEventListener('change', select);
    };
  }, []);

  <View class="page">
    <bake-container id="event-form" data-testid="form" class="form" onFocus={(e) => record('focus-parent', e, null, true)} onKeyDown={(e) => record('key-parent', e, null, true)}>
      @if (WEB) {
        <>
          <TextInput class="field" testID="field" accessibilityLabel="Field" />
          <Switch testID="check" accessibilityLabel="Check" value={checked} onValueChange={setChecked} />
          <Picker accessibilityLabel="Pick" selectedValue={selected} onValueChange={setSelected}>
            <Picker.Item label="Apple" value="a" />
            <Picker.Item label="Banana" value="b" />
          </Picker>
        </>
      } @else {
        <>
          <bake-textinput class="field" data-testid="field" aria-label="Field" onInput={(e) => record('input', e, 'value', false)} />
          <bake-textinput class="field" data-testid="commit" aria-label="Commit" onSubmit={(e) => record('submit', e, 'value', false)} />
          <bake-switch data-testid="check" aria-label="Check" onChange={(e) => record('change', e, 'checked', false)} />
          <bake-custom customTypeId={CUSTOM_TYPE.Select} data-testid="select" aria-label="Pick" value={selected}
            onChange={(e) => { record('select', e, 'value', false); setSelected(e.target.value); }}>
            <bake-text data-value="a">Apple</bake-text>
            <bake-text data-value="b">Banana</bake-text>
          </bake-custom>
        </>
      }
    </bake-container>
    <ScrollView class="list" testID="list" onScroll={(e) => record('scroll', e, 'scrollTop', false)}>
      @for (const r of ROWS; key r) {
        <Text class="row">{'Row ' + r}</Text>
      }
    </ScrollView>
    <View class="checks">
      @for (const n of NAMES; key n) {
        <Text class="check" testID={'check-' + n}>{n + ' ' + checks[n]}</Text>
      }
    </View>
  </View>
}
