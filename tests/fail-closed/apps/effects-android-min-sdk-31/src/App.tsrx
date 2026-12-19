// expect: css-filter-function
// target: android
// CSS filters are outside the native subset at every Android API level.
import { View } from '@bake-native/octane';
export function App() @{
  <View>
    <View class="hero">Hero</View>
    <View style={{ filter: 'drop-shadow(0 1px 2px red)' }}>Badge</View>
    <style>
      .hero { filter: brightness(1.1) blur(2px); }
    </style>
  </View>
}
