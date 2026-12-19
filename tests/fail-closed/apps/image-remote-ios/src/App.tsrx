// expect: (none)
// target: ios
// iOS (like Windows and macOS) loads http(s) images through the fetch transport (URLSession).
import { Image } from '@bake-native/octane';
export function App() @{
  <Image source="https://example.com/photo.png" />
}
