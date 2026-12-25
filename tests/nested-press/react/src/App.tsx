/** @jsxImportSource @bake-native/react */
import { Pressable, type PressEvent, Text, View } from '@bake-native/react';
import { useState } from 'react';

// "Menu" is in the middle of the row. Its press opens the menu and not the row, because onPress stops it.
// A long press on it does the same, and no press follows at the lift.
export default function App() {
  const [row, setRow] = useState(0);
  const [menu, setMenu] = useState(0);
  const [held, setHeld] = useState(0);
  const [rowHeld, setRowHeld] = useState(0);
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
    </View>
  );
}
