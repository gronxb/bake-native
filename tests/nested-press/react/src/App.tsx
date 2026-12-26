/** @jsxImportSource @bake-native/react */
import {
  Pressable,
  type PressEvent,
  ScrollView,
  Text,
  TextInput,
  type TextInputHandle,
  View,
} from '@bake-native/react';
import { useRef, useState } from 'react';

// "Menu" is in the middle of the row. Its press opens the menu and not the row, because onPress stops it.
// A long press on it does the same, and no press follows at the lift.
// Nothing in the list below is pressed by its middle: a disabled button is there each time. The list scrolls from it.
// The last row is no button for a screen reader, so the field in it is one of its own. A press on the row focuses it.
export default function App() {
  const [row, setRow] = useState(0);
  const [menu, setMenu] = useState(0);
  const [held, setHeld] = useState(0);
  const [rowHeld, setRowHeld] = useState(0);
  const [pressed, setPressed] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const field = useRef<TextInputHandle>(null);
  const count = () => setPressed((n) => n + 1);
  const openMenu = (event: PressEvent) => {
    event.stopPropagation();
    setMenu((n) => n + 1);
  };
  const holdMenu = (event: PressEvent) => {
    event.stopPropagation();
    setHeld((n) => n + 1);
  };
  return (
    <View className="page">
      <Text testID="state">{`row ${row} menu ${menu} held ${held} row held ${rowHeld}`}</Text>
      <Pressable
        testID="row"
        className="row"
        accessibilityLabel="Row"
        onPress={() => setRow((n) => n + 1)}
        onLongPress={() => setRowHeld((n) => n + 1)}
      >
        <Pressable className="menu" accessibilityLabel="Menu" onPress={openMenu} onLongPress={holdMenu}>
          <Text>Menu</Text>
        </Pressable>
      </Pressable>
      <Text testID="off-state">{`pressed ${pressed} ${scrolled ? 'scrolled' : 'at rest'}`}</Text>
      <ScrollView testID="list" className="list" onScroll={() => setScrolled(true)}>
        <Pressable testID="row-of-off" className="off" accessibilityLabel="Row of a disabled button" onPress={count}>
          <Pressable className="small" accessibilityLabel="Disabled button" disabled onPress={count}>
            <Text>Off</Text>
          </Pressable>
        </Pressable>
        <Pressable testID="off-row" className="off" accessibilityLabel="Disabled row" disabled onPress={count}>
          <Pressable className="small" accessibilityLabel="Button in it" onPress={count} onLongPress={count}>
            <Text>In it</Text>
          </Pressable>
        </Pressable>
        <Pressable testID="off" className="off" accessibilityLabel="Off" disabled onPress={count}>
          <Text>Disabled</Text>
        </Pressable>
        <View className="rest" />
      </ScrollView>
      <Pressable testID="name-row" className="name-row" accessible={false} onPress={() => field.current?.focus()}>
        <Text>Name</Text>
        <TextInput ref={field} className="name-field" aria-label="Display name" />
      </Pressable>
    </View>
  );
}
