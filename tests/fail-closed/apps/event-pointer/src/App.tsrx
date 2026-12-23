// expect: view-prop-unknown

import { View } from '@bake-native/octane';
export function App() @{
  <View onPointerRawUpdate={() => {}}>Drag</View>
}
