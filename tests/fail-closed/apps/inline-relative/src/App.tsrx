// expect: (none)
// `inline-block` on nested Text is supported (docs/content/docs/reference/support.mdx).

import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Text>Price <Text class="up">9</Text> <Text class="badge">new</Text></Text>
    <style>.badge { display: inline-block; } .up { position: relative; top: -4px; }</style>
  </>
}
