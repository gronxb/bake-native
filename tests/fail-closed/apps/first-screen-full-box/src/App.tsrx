// expect: first-screen-empty
// target: ios
// A box that fills the root is the page, not content.
import { View } from '@bake-native/octane';

export function App() @{
  <View style={{ width: '100%', height: '100%', backgroundColor: 'white' }} />
}
