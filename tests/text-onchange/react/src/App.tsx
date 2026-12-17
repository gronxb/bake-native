import { useEffect, useRef, useState } from 'react';
import type { CompositionEvent, FormEvent, KeyboardEvent } from 'react';

// React's onChange of a text field or textarea runs on every edit, as in React DOM: each
// keystroke shows in the mirror line below the field without Return. The handlers read
// event.target (the field either way), so this checks only when onChange runs. ../octane is the
// Octane version, whose onChange stays the DOM's change (commit and blur).
// tests/e2e/scenarios/text-onchange drives both on each host.
export default function App() {
  const [field, setField] = useState('');
  const [area, setArea] = useState('');
  const fieldRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [changes, setChanges] = useState<string[]>([]);
  useEffect(() => {
    const input = fieldRef.current;
    if (!input) return;
    const change = (event: Event) => {
      if (event.target !== input || event.currentTarget !== input) return;
      const value = input.value;
      setChanges((previous) => [...previous, value]);
    };
    input.addEventListener('change', change);
    return () => input.removeEventListener('change', change);
  }, []);

  const [traits, setTraits] = useState('');
  const [clamped, setClamped] = useState('100');
  const [imperativeSeen, setImperativeSeen] = useState('50');
  const [trace, setTrace] = useState('');
  const [keys, setKeys] = useState('');
  const [digits, setDigits] = useState(false);
  const [block, setBlock] = useState<'key' | 'edit' | 'set' | null>(null);
  function key(field: string, phase: 'D' | 'U', event: KeyboardEvent) {
    setKeys((text) => text + ` ${field}:${phase}:${event.key}`);
  }
  function arm(mode: typeof block) {
    fieldRef.current?.blur();
    areaRef.current?.blur();
    setBlock(mode);
  }
  function editDigits(enabled: boolean) {
    arm(null);
    setDigits(enabled);
    setField(enabled ? '1' : '');
    setArea(enabled ? '1' : '');
  }
  function down(field: string, event: KeyboardEvent, setValue: (value: string) => void) {
    key(field, 'D', event);
    setTrace('D:' + event.key + ':' + event.code + ':' + event.keyCode);
    if (block === 'key' || block === 'set') event.preventDefault();
    if (block === 'set') {
      setBlock(null);
      setValue(digits ? '2' : 'x');
    }
  }
  function append(kind: string, event: FormEvent) {
    const native = event.nativeEvent ?? event;
    if (!('inputType' in native) || !('data' in native)) return;
    setTrace((text) => text + ' ' + kind + ':' + native.inputType + ':' + native.data);
  }
  function before(event: FormEvent) {
    append('B', event);
    if (block === 'edit') event.preventDefault();
  }
  function composition(phase: 'C' | 'E', event: CompositionEvent) {
    setTrace((text) => text + ` ${phase}:` + event.data);
  }
  function up(field: string, event: KeyboardEvent) {
    key(field, 'U', event);
    setTrace((text) => text + ' U:' + event.key);
  }

  return (
    <main className="page">
      <input
        ref={fieldRef}
        className="field"
        aria-label="Name"
        placeholder="Name"
        value={field}
        onChange={(e) => setField(e.target.value)}
        inputMode={digits ? 'numeric' : 'text'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={(e) => down('name', e, setField)}
        onKeyUp={(e) => up('name', e)}
        onCompositionUpdate={(e) => composition('C', e)}
        onCompositionEnd={(e) => composition('E', e)}
        {...(import.meta.env.BAKE_TARGET === 'ios' || import.meta.env.BAKE_TARGET === 'android'
          ? { onBeforeInput: before }
          : {})}
        onInput={(e) => append('I', e)}
      />
      <p className="mirror" data-testid="field-mirror">
        {'field: ' + field}
      </p>
      <textarea
        ref={areaRef}
        className="area"
        aria-label="Notes"
        placeholder="Notes"
        value={area}
        onChange={(e) => setArea(e.target.value)}
        inputMode={digits ? 'numeric' : 'text'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={(e) => down('notes', e, setArea)}
        onKeyUp={(e) => up('notes', e)}
        onCompositionUpdate={(e) => composition('C', e)}
        onCompositionEnd={(e) => composition('E', e)}
        {...(import.meta.env.BAKE_TARGET === 'ios' || import.meta.env.BAKE_TARGET === 'android'
          ? { onBeforeInput: before }
          : {})}
        onInput={(e) => append('I', e)}
      />
      <p className="mirror" data-testid="area-mirror">
        {'area: ' + area}
      </p>
      <p className="mirror">{'Committed names: ' + (changes.join(', ') || 'none')}</p>
      <input
        className="field"
        aria-label="Keyboard traits"
        value={traits}
        onChange={(e) => setTraits(e.target.value)}
        onKeyDown={(e) => key('traits', 'D', e)}
        onKeyUp={(e) => key('traits', 'U', e)}
        inputMode="email"
        enterKeyHint="send"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <p className="mirror">{'traits: ' + traits}</p>
      <input
        className="field"
        aria-label="Max 100"
        value={clamped}
        inputMode="numeric"
        onChange={(e) => {
          const digitsOnly = e.target.value.replace(/[^0-9]/g, '');
          if (digitsOnly === '') {
            setClamped('');
            return;
          }
          const n = Number(digitsOnly);
          setClamped(n > 100 ? '100' : String(n));
        }}
      />
      <p className="mirror" data-testid="clamped-mirror">
        {'clamped: ' + clamped}
      </p>
      <input
        className="field"
        aria-label="Imperative max 50"
        defaultValue="50"
        inputMode="numeric"
        onChange={(e) => {
          const digitsOnly = e.target.value.replace(/[^0-9]/g, '');
          const next = digitsOnly !== '' && Number(digitsOnly) > 50 ? '50' : digitsOnly;
          if (e.target.value !== next) {
            e.target.value = next;
          }
          setImperativeSeen(next);
        }}
      />
      <p className="mirror" data-testid="imperative-mirror">
        {'imperative: ' + imperativeSeen}
      </p>
      <p className="mirror" data-testid="soft-trace">
        {trace}
      </p>
      <div>
        <button onClick={() => arm('key')}>Block key</button>
        <button onClick={() => arm('edit')}>Block edit</button>
        <button onClick={() => arm('set')}>Set value on key</button>
        <button onClick={() => editDigits(!digits)}>{digits ? 'Use letters' : 'Use digits'}</button>
      </div>
      <p className="mirror">{'keys:' + keys}</p>
    </main>
  );
}
