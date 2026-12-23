// expect: text-prop-unknown
// Text has no onLayout. Wrap it in a View that has one.
import { Text } from '@bake-native/octane';

export function App() @{
  <Text onLayout={() => {}}>Hello</Text>
}
