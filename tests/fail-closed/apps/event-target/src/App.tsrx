// expect: event-target
// target: ios

import { View } from '@bake-native/octane';
export function App() @{
  <View onWheel={() => {}}>Scroll</View>
}
