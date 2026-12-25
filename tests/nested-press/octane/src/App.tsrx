import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// "Menu" is in the middle of the row. Its press opens the menu and not the row, because onPress stops it.
// A long press on it does its own thing, and no press follows at the lift.
export function App() @{
  const [row, setRow] = useState(0);
  const [menu, setMenu] = useState(0);
  const [held, setHeld] = useState(0);
  const openMenu = (event) => {
    event.stopPropagation();
    setMenu((n) => n + 1);
  };

  <View class="page">
    <Text testID="state">{'row ' + row + ' menu ' + menu + ' held ' + held}</Text>
    <Pressable testID="row" class="row" accessibilityLabel="Row" onPress={() => setRow((n) => n + 1)}>
      <Pressable class="menu" accessibilityLabel="Menu" onPress={openMenu} onLongPress={() => setHeld((n) => n + 1)}>
        <Text>Menu</Text>
      </Pressable>
    </Pressable>
  </View>
}
