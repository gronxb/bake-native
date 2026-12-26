import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// The Octane version of ../react: `html`, `body` and `#root` fill the window, and `#root` is a flex column
// (styles.css). `corner` is placed at the bottom of the window itself and says where the window ends.
export function App() @{
  const [presses, setPresses] = useState(0);

  <>
    <View class="header" testID="header"><Text testID="presses">{'pressed ' + presses}</Text></View>
    <View class="middle" testID="middle"><View class="half" testID="half" /></View>
    <Pressable class="footer" testID="footer" accessibilityLabel="Footer" onPress={() => setPresses((count) => count + 1)}><Text>Footer</Text></Pressable>
    <View class="corner" testID="corner" />
  </>
}
