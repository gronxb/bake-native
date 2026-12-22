// expect: (none)
// target: ios
// A small box in another color than the page is content.
import { View } from '@bake-native/octane';

export function App() @{
  <View style={{ width: 48, height: 48, backgroundColor: 'red' }} />
}
