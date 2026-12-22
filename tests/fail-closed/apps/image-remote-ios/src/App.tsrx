// expect: (none)
// target: ios
// iOS (like Windows and macOS) loads http(s) images through the fetch transport (URLSession).
// The text is there because an image alone is an empty first screen.
import { Image, Text } from '@bake-native/octane';
export function App() @{
  <Text>Photo</Text>
  <Image source="https://example.com/photo.png" />
}
