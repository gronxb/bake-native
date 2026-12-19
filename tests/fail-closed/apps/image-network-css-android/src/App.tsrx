// expect: css-value
// target: android
// A stylesheet URL is outside the supported background-image subset.
import './app.css';
import { View } from '@bake-native/octane';
export function App() @{
  <View class="hero" />
}
