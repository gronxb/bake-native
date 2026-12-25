import { StyleSheet, View } from '@bake-native/octane';

export { StyleSheet };

// The page of tests/style-order/custom-properties.test.ts.
export function App({ style }) @{
  <View style={style}><View><View className="leaf" /></View></View>
}
