// expect: unresolved-import
// target: android
import { Pressable } from '@bake-native/octane';
export function App() @{
  <Pressable onPress={(event) => import(event.target.id)}>Load</Pressable>
}
