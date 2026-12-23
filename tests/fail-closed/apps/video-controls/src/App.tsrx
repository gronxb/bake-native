// expect: view-prop-unknown
// Native host markup does not expose browser media controls.
import { View } from '@bake-native/octane';
export function App() @{
  <View controls />
}
