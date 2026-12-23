// expect: (none)
// target: android
// Every host loads a network background-image; no device test shows it yet (#647).
import './app.css';
import { View } from '@bake-native/octane';
export function App() @{
  <View class="hero" />
}
