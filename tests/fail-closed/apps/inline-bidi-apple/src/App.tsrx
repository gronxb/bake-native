// expect: (none)
// target: mac

import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Text>שלום <Text class="badge">3</Text></Text>
    <style>.badge { font-weight: bold; }</style>
  </>
}
