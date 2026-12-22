/** @jsxImportSource @bake-native/react */
import { KeyboardAwareScrollView, Pressable, Text, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import type { TextInputProps } from '@bake-native/react';
type Key = NonNullable<Parameters<NonNullable<TextInputProps['onKeyDown']>>[0]> & { keyCode?: number };

// The mirror follows every TextInput edit. A separate change listener records commits.
export default function App() {
  const [field, setField] = useState('');
  const [area, setArea] = useState('');
  const [edits, setEdits] = useState('');
  const [sent, setSent] = useState('');
  const [blurs, setBlurs] = useState(0);
  const record: TextInputProps['onChange'] = (event) => {
    const value = event.target.value;
    setEdits((previous) => previous + '/' + value);
  };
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
  function key(field: string, phase: 'D' | 'U', event: Key) {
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
  function down(field: string, event: Key, setValue: (value: string) => void) {
    key(field, 'D', event);
    setTrace('D:' + event.key + ':' + event.code + ':' + event.keyCode);
    if (block === 'key' || block === 'set') event.preventDefault?.();
    if (block === 'set') {
      setBlock(null);
      setValue(digits ? '2' : 'x');
    }
  }
  function append(kind: string, event: Event) {
    if (!('inputType' in event) || !('data' in event)) return;
    setTrace((text) => text + ' ' + kind + ':' + event.inputType + ':' + event.data);
  }
  function before(event: Event) {
    append('B', event);
    if (block === 'edit') event.preventDefault();
  }
  function composition(phase: 'C' | 'E', event: Event) {
    setTrace((text) => text + ` ${phase}:` + (event as CompositionEvent).data);
  }
  function up(field: string, event: Key) {
    key(field, 'U', event);
    setTrace((text) => text + ' U:' + event.key);
  }

  // These raw editing events are available on the element, outside TextInput's value callbacks.
  const traitsRef = useRef<HTMLInputElement>(null);
  const limitRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const cleanups: (() => void)[] = [];
    for (const [field, el] of [
      ['name', fieldRef.current],
      ['notes', areaRef.current],
      ['traits', traitsRef.current],
    ] as const) {
      if (!el) continue;
      const listen = (name: string, handler: (event: Event) => void) => {
        el.addEventListener(name, handler);
        cleanups.push(() => el.removeEventListener(name, handler));
      };
      listen('keyup', (e) =>
        field === 'traits' ? key(field, 'U', e as KeyboardEvent) : up(field, e as KeyboardEvent),
      );
      if (field === 'traits') continue;
      listen('compositionupdate', (e) => composition('C', e));
      listen('compositionend', (e) => composition('E', e));
      if (import.meta.env.BAKE_TARGET === 'ios' || import.meta.env.BAKE_TARGET === 'android')
        listen('beforeinput', before);
      if (import.meta.env.BAKE_TARGET === 'web') {
        // Let React's delegated onChange read the edit before updating the trace.
        const input = (event: Event) => {
          if (event.target === el) append('I', event);
        };
        document.addEventListener('input', input);
        cleanups.push(() => document.removeEventListener('input', input));
      } else listen('input', (e) => append('I', e));
    }
    return () => cleanups.forEach((remove) => remove());
  }, [block]);
  return (
    <KeyboardAwareScrollView style={{ height: '100dvh' }} contentContainerClassName="page" bottomOffset={32}>
      <View className="actions">
        <Pressable className="btn" onPress={() => fieldRef.current?.focus()}>
          <Text>Focus name</Text>
        </Pressable>
        <Pressable className="btn" onPress={() => areaRef.current?.focus()}>
          <Text>Focus notes</Text>
        </Pressable>
        <Pressable
          className="btn"
          onPointerDown={(e) => e.preventDefault()}
          onPress={() => {
            fieldRef.current?.blur();
            areaRef.current?.blur();
          }}
        >
          <Text>Blur</Text>
        </Pressable>
      </View>
      <input
        ref={fieldRef}
        className="field"
        testID="field"
        accessibilityLabel="Name"
        placeholder="Name"
        value={field}
        onChangeText={setField}
        onChange={record}
        onBlur={() => setBlurs((n) => n + 1)}
        keyboardType={digits ? 'numeric' : 'default'}
        autoCapitalize="none"
        autoCorrect={false}
        onKeyDown={(e) => down('name', e, setField)}
      />
      <Text className="mirror" testID="field-mirror">
        {'field: ' + field}
      </Text>
      <input
        multiline={true}
        ref={areaRef}
        className="area"
        testID="area"
        accessibilityLabel="Notes"
        placeholder="Notes"
        value={area}
        onChangeText={setArea}
        onChange={record}
        keyboardType={digits ? 'numeric' : 'default'}
        autoCapitalize="none"
        autoCorrect={false}
        onKeyDown={(e) => down('notes', e, setArea)}
      />
      <Text className="mirror" testID="area-mirror">
        {'area: ' + area}
      </Text>
      <View className="actions">
        <Text className="mirror" testID="edits">
          {'Edits' + edits}
        </Text>
        <Text className="mirror" testID="actions">
          {'Blurs ' + blurs + ' sent ' + (sent || '-')}
        </Text>
        <Text className="mirror">{'Committed names: ' + (changes.join(', ') || 'none')}</Text>
      </View>
      <input
        className="field"
        ref={traitsRef}
        testID="traits"
        accessibilityLabel="Keyboard traits"
        value={traits}
        onChange={(event) => {
          setTraits(event.target.value);
          record(event);
        }}
        onSubmitEditing={(e) => setSent(e.nativeEvent.text)}
        onKeyDown={(e) => key('traits', 'D', e)}
        keyboardType="email-address"
        returnKeyType="send"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Text className="mirror">{'traits: ' + traits}</Text>
      <Text className="mirror" testID="soft-trace">
        {trace}
      </Text>
      <View className="actions">
        <Pressable className="btn" onPress={() => arm('key')} accessibilityLabel="Block key">
          <Text>Block key</Text>
        </Pressable>
        <Pressable className="btn" onPress={() => arm('edit')} accessibilityLabel="Block edit">
          <Text>Block edit</Text>
        </Pressable>
        <Pressable className="btn" onPress={() => arm('set')} accessibilityLabel="Set value on key">
          <Text>Set value on key</Text>
        </Pressable>
        <Pressable className="btn" onPress={() => editDigits(!digits)}>
          <Text>{digits ? 'Use letters' : 'Use digits'}</Text>
        </Pressable>
      </View>
      <Text className="mirror">{'keys:' + keys}</Text>
      <input
        className="field"
        testID="clamped"
        accessibilityLabel="Max 100"
        value={clamped}
        keyboardType="numeric"
        onChangeText={(text) => {
          const digitsOnly = text.replace(/[^0-9]/g, '');
          if (digitsOnly === '') {
            setClamped('');
            return;
          }
          const n = Number(digitsOnly);
          setClamped(n > 100 ? '100' : String(n));
        }}
      />
      <Text className="mirror" testID="clamped-mirror">
        {'clamped: ' + clamped}
      </Text>
      <input
        className="field"
        ref={limitRef}
        testID="imperative"
        accessibilityLabel="Imperative max 50"
        defaultValue="50"
        keyboardType="numeric"
        onChangeText={(text) => {
          const digitsOnly = text.replace(/[^0-9]/g, '');
          const next = digitsOnly !== '' && Number(digitsOnly) > 50 ? '50' : digitsOnly;
          if (limitRef.current && text !== next) {
            limitRef.current.value = next;
          }
          setImperativeSeen(next);
        }}
      />
      <Text className="mirror" testID="imperative-mirror">
        {'imperative: ' + imperativeSeen}
      </Text>
    </KeyboardAwareScrollView>
  );
}
