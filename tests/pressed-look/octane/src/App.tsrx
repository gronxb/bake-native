import { Pressable, ScrollView, Text, TextInput, TouchableOpacity, View } from '@bake-native/octane';
import { useState } from 'octane';
import './styles.css';

// Buttons whose look changes the paint order while the finger is down (tests/e2e/scenarios/pressed-look,
// every platform). The first line counts the events of the button used last. The field and the line about its
// box are up there too, because a software keyboard covers the lower half of the page. The list has every button
// that was used, with its press-in, press and press-out: a tap is one of each. The same page in React is ../../react.
const none = { in: 0, press: 0, out: 0 };

function Styled({ name, note, look }) @{
  <Pressable
    class="button"
    testID={name}
    onPressIn={() => note(name, 'in')}
    onPress={() => note(name, 'press')}
    onPressOut={() => note(name, 'out')}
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
}

/** The look comes from the press-in handler, at once or `wait` ms later. */
function FromHandler({ name, note, wait }) @{
  const [on, setOn] = useState(false);
  <Pressable
    class="button"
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
}

function Buttons({ where, note }) @{
  const touchable = `${where} touchable`;
  <>
    <Styled name={`${where} transform`} note={note} look="transform" />
    <Styled name={`${where} opacity`} note={note} look="opacity" />
    <Styled name={`${where} z-index`} note={note} look="z-index" />
    <FromHandler name={`${where} at once`} note={note} wait={0} />
    <FromHandler name={`${where} later`} note={note} wait={30} />
    <TouchableOpacity
      class="button"
      testID={touchable}
      onPressIn={() => note(touchable, 'in')}
      onPress={() => note(touchable, 'press')}
      onPressOut={() => note(touchable, 'out')}
    >
      <Text>{touchable}</Text>
    </TouchableOpacity>
  </>
}

export function App() @{
  const [counts, setCounts] = useState({});
  const [last, setLast] = useState('none');
  const [faded, setFaded] = useState(false);
  const [blurs, setBlurs] = useState(0);
  const note = (name, event) => {
    setLast(name);
    setCounts((all) => {
      const one = all[name] ?? none;
      return { ...all, [name]: { ...one, [event]: one[event] + 1 } };
    });
  };
  const line = (n) => `in ${n.in} press ${n.press} out ${n.out}`;
  const list = Object.entries(counts).map(([name, n]) => `${name} ${n.in}/${n.press}/${n.out}`);
  <View class="page">
    <Text class="status">{`${last}: ${line(counts[last] ?? none)}`}</Text>
    <Text class="status">{`box ${faded ? 'faded' : 'plain'}, blurred ${blurs}`}</Text>
    <Text class="list" testID="list">
      {list.join(', ')}
    </Text>
    <ScrollView class="field-scroll">
      <View style={faded ? { opacity: 0.9 } : null}>
        <TextInput
          class="field"
          testID="field"
          accessibilityLabel="Field"
          onFocus={() => setTimeout(() => setFaded(true), 300)}
          onBlur={() => setBlurs((n) => n + 1)}
        />
      </View>
    </ScrollView>
    <View class="group">
      <Buttons where="page" note={note} />
    </View>
    <ScrollView class="scroll">
      <Buttons where="scroll" note={note} />
      <View class="rest" />
    </ScrollView>
    <View class="pair">
      <Pressable
        class="under"
        testID="under"
        accessibilityLabel="Under"
        onPress={() => note('under', 'press')}
        style={({ pressed }) => (pressed ? { zIndex: 2 } : null)}
      />
      <Pressable class="over" testID="over" accessibilityLabel="Over" onPress={() => note('over', 'press')} />
    </View>
  </View>
}
