// expect: (none)
// target: android
// filter: blur() / drop-shadow() with android.minSdk 29 (bake.config.ts): software-rasterized via bake-core::paint_effects.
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
