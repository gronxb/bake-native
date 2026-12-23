// expect: css-env
// The on-screen keyboard is not an env() variable on native targets (yet).

import { View } from '@bake-native/octane';
export function App() @{
  <View style={{ paddingBottom: 'env(keyboard-inset-height, 0px)' }}>Composer</View>
}
