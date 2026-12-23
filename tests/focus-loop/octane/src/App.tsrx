import { Pressable, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';

// The Octane version of ../../react/src/App.tsx (issue 638). TextInput takes no ref here yet (issue 512), so this uses input.
export function App() @{
  const a = useRef(null);
  const b = useRef(null);
  const count = useRef(0);
  const [heard, setHeard] = useState('');
  const [answers, setAnswers] = useState('-');
  const hear = (what) => {
    count.current += 1;
    if (count.current > 40) return;
    console.log('FOCUSLOOP ' + count.current + ' ' + what);
    setHeard((all) => all + ' ' + what);
  };
  const press = (name, run) => {
    console.log('FOCUSLOOP press ' + name);
    count.current = 0;
    setHeard('');
    setAnswers('no');
    setTimeout(() => setAnswers('yes'), 1000);
    run();
  };

  <View class="page">
    <View class="actions">
      <Pressable class="btn" accessibilityLabel="Focus A" onPress={() => press('Focus A', () => a.current?.focus())}><Text>Focus A</Text></Pressable>
      <Pressable class="btn" accessibilityLabel="A then blur" onPress={() => press('A then blur', () => { a.current?.focus(); a.current?.blur(); })}><Text>A then blur</Text></Pressable>
      <Pressable class="btn" accessibilityLabel="A then B" onPress={() => press('A then B', () => { a.current?.focus(); b.current?.focus(); })}><Text>A then B</Text></Pressable>
    </View>
    <Text testID="state">{'FOCUSLOOP answers ' + answers + ' heard' + heard}</Text>
    <input ref={a} class="field" aria-label="Field A" onFocus={() => hear('+a')} onBlur={() => hear('-a')} />
    <input ref={b} class="field" aria-label="Field B" onFocus={() => hear('+b')} onBlur={() => hear('-b')} />
  </View>
}
