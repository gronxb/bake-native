import { Pressable, ScrollView, Text, TextInput, TouchableOpacity, View } from '@bake-native/react';
import { useState } from 'react';
import './styles.css';

// Buttons whose look changes the paint order while the finger is down (tests/e2e/scenarios/pressed-look,
// every platform). The first line counts the events of the button used last. The field and the line about its
// box are up there too, because a software keyboard covers the lower half of the page. The list has every button
// that was used, with its press-in, press and press-out: a tap is one of each. The small line at
// the right counts the ended presses and has the time of the last one, for tests/e2e/support/hold.ts.
// The same page in Octane is ../../octane.
type Event = 'in' | 'press' | 'out';
type Props = { name: string; note: (name: string, event: Event, e?: unknown) => void };
type Look = 'transform' | 'opacity' | 'z-index';
const none = { in: 0, press: 0, out: 0 };

type Stamp = { timeStamp: number; heldMs?: number };

// `heldMs`: how long the finger was down when the host sent the event. A mouse press has none, there the time
// between the two events counts. `handlers` is the same time by the clock of the handlers.
const began = { event: 0, handler: 0 };
function press(event: Event, e: unknown) {
  const { timeStamp, heldMs = 0 } = e as Stamp;
  if (event === 'in') Object.assign(began, { event: timeStamp - heldMs, handler: Date.now() - heldMs });
  const ms = { events: heldMs || timeStamp - began.event, handlers: Date.now() - began.handler };
  return `events ${Math.floor(ms.events)} ms, handlers ${Math.floor(ms.handlers)} ms`;
}

function Styled({ name, note, look }: Props & { look: Look }) {
  return (
    <Pressable
      className="button"
      testID={name}
      onPressIn={(e: unknown) => note(name, 'in', e)}
      onPress={() => note(name, 'press')}
      onPressOut={(e: unknown) => note(name, 'out', e)}
      style={({ pressed }) =>
        !pressed
          ? null
          : look === 'opacity'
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
  return (
    <Pressable
      className="button"
      testID={name}
      onPressIn={(e: unknown) => {
        note(name, 'in', e);
        if (wait) setTimeout(() => setOn(true), wait);
        else setOn(true);
      }}
      onPress={() => note(name, 'press')}
      onPressOut={(e: unknown) => {
        note(name, 'out', e);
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
        onPressIn={(e: unknown) => note(touchable, 'in', e)}
        onPress={() => note(touchable, 'press')}
        onPressOut={(e: unknown) => note(touchable, 'out', e)}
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
  const [held, setHeld] = useState({ count: 0, time: 'none' });
  const note = (name: string, event: Event, e?: unknown) => {
    setLast(name);
    // The line changes with the press-out, in the render that the count of press-outs causes anyway.
    const time = e ? press(event, e) : '';
    if (event === 'out') setHeld((all) => ({ count: all.count + 1, time }));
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
      <Text className="held" testID="held">{`held ${held.count}: ${held.time}`}</Text>
      <Text className="list" testID="list">
        {list.join(', ')}
      </Text>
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
