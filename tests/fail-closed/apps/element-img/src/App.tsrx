// expect: (none)
// target: android
// <Image> builds on every target (it was element-target on iOS, macOS and Android).
// The text is there because an image alone is an empty first screen.
import { Image, Text } from '@bake-native/octane';
export function App() @{
  <Text>Photo</Text>
  <Image source="./photo.png" />
}
