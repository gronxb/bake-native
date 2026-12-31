/** @jsxImportSource @bake-native/react */
import { Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';

// `html`, `body` and `#root` fill the window, and `#root` is a flex column (styles.css). So the header, the middle
// and the footer share the height of the window without a view around them. `corner` is placed at the bottom of the
// window itself: it says where the window ends, on every host. What the three paint shows beside `middle`, and `under`
// lies over `html` and below `#root`.
// The second press gives `terms`, a box of fixed size, a text that ends far below the window: the page scrolls to its
// end then, as in a browser, and no longer with the next press.
const LONG = Array(100).fill('and more terms').join(' ');

export default function App() {
  const [presses, setPresses] = useState(0);
  return (
    <>
      <View className="header" testID="header">
        <Text testID="presses">{`pressed ${presses}`}</Text>
      </View>
      <View className="middle" testID="middle">
        <View className="half" testID="half">
          <Text className="terms" testID="terms">
            {presses === 2 ? LONG : 'Terms'}
          </Text>
        </View>
      </View>
      <Pressable
        className="footer"
        testID="footer"
        accessibilityLabel="Footer"
        onPress={() => setPresses((count) => count + 1)}
      >
        <Text>Footer</Text>
      </Pressable>
      <View className="corner" testID="corner" />
      <View className="under" />
    </>
  );
}
