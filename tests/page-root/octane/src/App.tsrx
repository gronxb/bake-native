import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// The Octane version of ../react: `html`, `body` and `#root` fill the window, and `#root` is a flex column
// (styles.css). `corner` is placed at the bottom of the window itself and says where the window ends. What the three
// paint shows beside `middle`, and `under` lies over `html` and below `#root`.
// The second press gives `terms`, a box of fixed size, a text that ends far below the window: the page scrolls to its
// end then, as in a browser, and no longer with the next press.
const LONG = Array(100).fill('and more terms').join(' ');

export function App() @{
  const [presses, setPresses] = useState(0);

  <>
    <View class="header" testID="header"><Text testID="presses">{'pressed ' + presses}</Text></View>
    <View class="middle" testID="middle"><View class="half" testID="half"><Text class="terms" testID="terms">{presses === 2 ? LONG : 'Terms'}</Text></View></View>
    <Pressable class="footer" testID="footer" accessibilityLabel="Footer" onPress={() => setPresses((count) => count + 1)}><Text>Footer</Text></Pressable>
    <View class="corner" testID="corner" />
    <View class="under" />
  </>
}
