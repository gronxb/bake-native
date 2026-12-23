import { Pressable, ScrollView, Text, TextInput, TouchableOpacity, View } from '@bake-native/react';
import { useState } from 'react';
import './styles.css';

// Buttons whose look changes the paint order while the finger is down (tests/e2e/scenarios/pressed-look,
// every platform). The first line counts the events of the button used last. The field and the line about its
// box are up there too, because a software keyboard covers the lower half of the page. The list has every button
// that was used, with its press-in, press and press-out: a tap is one of each. The same page in Octane is ../../octane.
type Event = 'in' | 'press' | 'out';
type Props = { name: string; note: (name: string, event: Event) => void };
type Look = 'transform' | 'opacity' | 'z-index';
const none = { in: 0, press: 0, out: 0 };

function Styled({ name, note, look }: Props & { look: Look }) {
  return (
    <Pressable
      className="button"
      testID={name}
      onPressIn={() => note(name, 'in')}
      onPress={() => note(name, 'press')}
      onPressOut={() => note(name, 'out')}
      style={({ pressed }) =>
        !pressed
          ? null
          : ((globalThis as unknown as { seen: boolean }).seen = true) && look === 'opacity'
            ? { opacity: 0.6 }
            : look === 'z-index'
              ? { zIndex: 2 }
              : { transform: 'translateY(1px)' }
      }
    >
      <Text>{name}</Text>
    </Pressable>
  );
}

/** The look comes from the press-in handler, at once or `wait` ms later. */
function FromHandler({ name, note, wait }: Props & { wait: number }) {
  const [on, setOn] = useState(false);
  if (on) (globalThis as unknown as { seen: boolean }).seen = true;
  return (
    <Pressable
      className="button"
      testID={name}
      onPressIn={() => {
        note(name, 'in');
        if (wait) setTimeout(() => setOn(true), wait);
        else setOn(true);
      }}
      onPress={() => note(name, 'press')}
      onPressOut={() => {
        note(name, 'out');
        setOn(false);
      }}
      style={on ? { transform: 'translateY(1px)' } : null}
    >
      <Text>{name}</Text>
    </Pressable>
  );
}

function Buttons({ where, note }: { where: string; note: Props['note'] }) {
  const touchable = `${where} touchable`;
  return (
    <>
      <Styled name={`${where} transform`} note={note} look="transform" />
      <Styled name={`${where} opacity`} note={note} look="opacity" />
      <Styled name={`${where} z-index`} note={note} look="z-index" />
      <FromHandler name={`${where} at once`} note={note} wait={0} />
      <FromHandler name={`${where} later`} note={note} wait={30} />
      <TouchableOpacity
        className="button"
        testID={touchable}
        onPressIn={() => note(touchable, 'in')}
        onPress={() => note(touchable, 'press')}
        onPressOut={() => note(touchable, 'out')}
      >
        <Text>{touchable}</Text>
      </TouchableOpacity>
    </>
  );
}

export default function App() {
  const [counts, setCounts] = useState<Record<string, typeof none>>({});
  const [last, setLast] = useState('none');
  const [faded, setFaded] = useState(false);
  const [blurs, setBlurs] = useState(0);
  const [held, setHeld] = useState<string[]>([]);
  const note = (name: string, event: Event) => {
    const g = globalThis as unknown as { t0: number; seen: boolean };
    if (event === 'in') { g.t0 = Date.now(); g.seen = false; }
    if (event === 'out') { const ms = Date.now() - g.t0; const seen = g.seen; setHeld((all) => [...all, `${ms}${seen ? 'L' : '-'}`]); }
    setLast(name);
    setCounts((all) => {
      const one = all[name] ?? none;
      return { ...all, [name]: { ...one, [event]: one[event] + 1 } };
    });
  };
  const line = (n: typeof none) => `in ${n.in} press ${n.press} out ${n.out}`;
  const list = Object.entries(counts).map(([name, n]) => `${name} ${n.in}/${n.press}/${n.out}`);
  return (
    <View className="page">
      <Text className="status">{`${last}: ${line(counts[last] ?? none)}`}</Text>
      <Text className="status">{`box ${faded ? 'faded' : 'plain'}, blurred ${blurs}`}</Text>
      <Text className="list" testID="list">
        {list.join(', ')}
      </Text>
      <Text className="list" testID="held" onPress={() => setHeld([])}>{`held ${held.join(' ')}`}</Text>
      <ScrollView className="field-scroll">
        <View style={faded ? { opacity: 0.9 } : null}>
          <TextInput
            className="field"
            testID="field"
            accessibilityLabel="Field"
            onFocus={() => setTimeout(() => setFaded(true), 300)}
            onBlur={() => setBlurs((n) => n + 1)}
          />
        </View>
      </ScrollView>
      <View className="group">
        <Buttons where="page" note={note} />
      </View>
      <ScrollView className="scroll">
        <Buttons where="scroll" note={note} />
        <View className="rest" />
      </ScrollView>
      <View className="pair">
        <Pressable
          className="under"
          testID="under"
          accessibilityLabel="Under"
          onPress={() => note('under', 'press')}
          style={({ pressed }) => (pressed ? { zIndex: 2 } : null)}
        />
        <Pressable className="over" testID="over" accessibilityLabel="Over" onPress={() => note('over', 'press')} />
      </View>
    </View>
  );
}
