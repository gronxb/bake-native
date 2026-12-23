// expect: (none)
// Element scroll events are delivered on every target, and an inner scroll container's
// `scroll` event carries scrollTop / scrollLeft.

import { View } from '@bake-native/octane';
export function App() @{
  <View class="list" onScroll={() => {}}>List</View>
}
