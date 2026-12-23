// expect: view-prop-unknown

import { View } from '@bake-native/octane';
export function App() @{
  <View onDoubleClick={() => {}}>Twice</View>
}
