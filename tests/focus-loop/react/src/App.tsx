/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { type ComponentRef, useRef, useState } from 'react';

type Field = ComponentRef<typeof TextInput>;

// Issue 638: one handler that moves the focus twice, or ("New field", or "z" typed in Field A) a field
// with the focus that makes room for a new one with autoFocus. A hardware key ends Android's touch mode,
// and touch mode decides who gets the focus next: "New field" is the case a finger can reach. "Heard" lists what the app hears. "answers" turns
// to yes one second after the press, so a page that hangs keeps "no". The log gets the first 40 events.
export default function App() {
  const a = useRef<Field>(null);
  const b = useRef<Field>(null);
  const count = useRef(0);
  const [heard, setHeard] = useState('');
  const [answers, setAnswers] = useState('-');
  const [swapped, setSwapped] = useState(false);
  const hear = (what: string) => {
    count.current += 1;
    if (count.current > 40) return;
    console.log('FOCUSLOOP ' + count.current + ' ' + what);
    setHeard((all) => all + ' ' + what);
  };
  const button = (name: string, run: () => void) => (
    <Pressable
      className="btn"
      accessibilityLabel={name}
      onPress={() => {
        console.log('FOCUSLOOP press ' + name);
        count.current = 0;
        setHeard('');
        setAnswers('no');
        setTimeout(() => setAnswers('yes'), 1000);
        run();
      }}
    >
      <Text>{name}</Text>
    </Pressable>
  );
  return (
    <View className="page">
      <View className="actions">
        {button('Focus A', () => a.current?.focus())}
        {button('A then blur', () => {
          a.current?.focus();
          a.current?.blur();
        })}
        {button('A then B', () => {
          a.current?.focus();
          b.current?.focus();
        })}
        {button('New field', () => setSwapped(true))}
      </View>
      <Text testID="state">{`FOCUSLOOP answers ${answers} heard${heard}`}</Text>
      {swapped ? (
        <TextInput
          key="c"
          className="field"
          accessibilityLabel="Field C"
          autoFocus
          onFocus={() => hear('+c')}
          onBlur={() => hear('-c')}
        />
      ) : (
        <TextInput
          key="a"
          ref={a}
          className="field"
          accessibilityLabel="Field A"
          onFocus={() => hear('+a')}
          onBlur={() => hear('-a')}
          onChangeText={(text) => {
            if (!text.endsWith('z')) return;
            console.log('FOCUSLOOP press Type z');
            setAnswers('no');
            setTimeout(() => setAnswers('yes'), 1000);
            setSwapped(true);
          }}
        />
      )}
      <TextInput
        ref={b}
        className="field"
        accessibilityLabel="Field B"
        onFocus={() => hear('+b')}
        onBlur={() => hear('-b')}
      />
    </View>
  );
}
