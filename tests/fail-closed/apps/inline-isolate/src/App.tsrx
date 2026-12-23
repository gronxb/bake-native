// expect: css-inline-isolate
// target: mac

import { Text } from '@bake-native/octane';
export function App() @{
  <Text>שלום <Text dir="ltr">world</Text> עולם</Text>
}
