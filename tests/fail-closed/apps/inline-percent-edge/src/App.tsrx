// expect: (none)
// A percentage on the edges of nested Text resolves against the containing block.

import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Text>Name <Text class="tag">value</Text></Text>
    <style>.tag { padding: 0 5%; }</style>
  </>
}
