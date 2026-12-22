// expect: first-screen-empty
// target: ios
// The same for a full box in a full box.
import { View } from '@bake-native/octane';

export function App() @{
  <View style={{ width: '100%', height: '100%', backgroundColor: 'white' }}>
    <View style={{ width: '100%', height: '100%', backgroundColor: 'black' }} />
  </View>
}
