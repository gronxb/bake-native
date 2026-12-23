/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

// Choose what the timer sets, tap the field, and type ㅎ ㅏ. The timer runs once, DELAY ms after the
// field holds 하, so the syllable is still open. ../octane is the Octane version.
const DELAY = 1500;
const EVENTS = ['compositionstart', 'compositionupdate', 'compositionend'];
type Mode = 'off' | 'clear' | 'same';

export default function App() {
  const [value, setValue] = useState('');
  const [mode, setMode] = useState<Mode>('off');
  const [log, setLog] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const add = (entry: string) => setLog((text) => text + ' ' + entry);

  function choose(next: Mode) {
    clearTimeout(timer.current);
    setMode(next);
    setValue('');
    setLog('');
  }
  function change(text: string) {
    setValue(text);
    add('input:' + text);
    if (mode === 'off' || text !== '하') return;
    const next = mode === 'clear' ? '' : 'ㅎ';
    setMode('off');
    timer.current = setTimeout(() => {
      setValue(next);
      add('timer:' + next);
    }, DELAY);
  }
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const listen = (event: Event) =>
      add(event.type.slice('composition'.length) + ':' + ((event as CompositionEvent).data ?? ''));
    for (const name of EVENTS) el.addEventListener(name, listen);
    return () => {
      for (const name of EVENTS) el.removeEventListener(name, listen);
      clearTimeout(timer.current);
    };
  }, []);

  return (
    <View className="page">
      <View className="actions">
        <Pressable
          className="btn"
          testID="timer-clear"
          accessibilityLabel="Timer clears"
          onPress={() => choose('clear')}
        >
          <Text>Timer clears</Text>
        </Pressable>
        <Pressable
          className="btn"
          testID="timer-same"
          accessibilityLabel="Timer sets ㅎ"
          onPress={() => choose('same')}
        >
          <Text>Timer sets ㅎ</Text>
        </Pressable>
        <Pressable className="btn" testID="timer-off" accessibilityLabel="No timer" onPress={() => choose('off')}>
          <Text>No timer</Text>
        </Pressable>
      </View>
      <TextInput
        ref={field}
        className="field"
        testID="field"
        accessibilityLabel="Word"
        value={value}
        onChangeText={change}
      />
      <Text testID="mode">{'Timer: ' + mode}</Text>
      <Text testID="value">{'Value: ' + value}</Text>
      <Text testID="log">{'Log:' + log}</Text>
    </View>
  );
}
