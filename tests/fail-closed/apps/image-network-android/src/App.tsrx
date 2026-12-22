// expect: (none)
// target: android
// Network images load through the Android host's fetch transport (HttpURLConnection) into the
// core's shared image cache, as on every native target: a static http(s) src builds clean.
// The text is there because an image alone is an empty first screen.
import { Image, Text } from '@bake-native/octane';
export function App() @{
  <Text>Photo</Text>
  <Image source="https://example.com/photo.png" />
}
