// expect: (none)
// target: android
// <Image> builds on every target (it was element-target on iOS, macOS and Android).
import { Image } from '@bake-native/octane';
export function App() @{
  <Image source="./photo.png" />
}
