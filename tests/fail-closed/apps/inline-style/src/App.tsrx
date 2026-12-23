// expect: css-text-decoration
// target: android

import { View } from '@bake-native/octane';
export function App() @{
  <View style={{ position: 'sticky', zIndex: 2, textDecorationLine: 'overline' }}>Header</View>
}
