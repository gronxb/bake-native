import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';

// Choose what the timer sets, tap the field, and type ㅎ ㅏ. The timer runs once, DELAY ms after the
// field holds 하, so the syllable is still open. ../react is the React version.
const DELAY = 1500;
const EVENTS = ['compositionstart', 'compositionupdate', 'compositionend'];

export function App() @{
  const [value, setValue] = useState('');
  const [mode, setMode] = useState('off');
  const [log, setLog] = useState('');
  const field = useRef(null);
  const timer = useRef(0);
  const add = (entry) => setLog((text) => text + ' ' + entry);

  function choose(next) {
    clearTimeout(timer.current);
    setMode(next);
    setValue('');
    setLog('');
  }
  function change(text) {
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
    const listen = (event) => add(event.type.slice('composition'.length) + ':' + (event.data ?? ''));
    for (const name of EVENTS) el.addEventListener(name, listen);
    return () => {
      for (const name of EVENTS) el.removeEventListener(name, listen);
      clearTimeout(timer.current);
    };
  }, []);

  <View class="page">
    <View class="actions">
      <Pressable class="btn" testID="timer-clear" accessibilityLabel="Timer clears" onPress={() => choose('clear')}><Text>Timer clears</Text></Pressable>
      <Pressable class="btn" testID="timer-same" accessibilityLabel="Timer sets ㅎ" onPress={() => choose('same')}><Text>Timer sets ㅎ</Text></Pressable>
      <Pressable class="btn" testID="timer-off" accessibilityLabel="No timer" onPress={() => choose('off')}><Text>No timer</Text></Pressable>
    </View>
    <TextInput ref={field} class="field" testID="field" accessibilityLabel="Word" value={value} onChangeText={change} />
    <Text testID="mode">{'Timer: ' + mode}</Text>
    <Text testID="value">{'Value: ' + value}</Text>
    <Text testID="log">{'Log:' + log}</Text>
  </View>
}
