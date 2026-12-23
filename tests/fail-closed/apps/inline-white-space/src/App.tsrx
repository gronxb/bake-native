// expect: (none)
// `inline-block` on nested Text is supported (docs/content/docs/reference/support.mdx).

import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Text class="keep">Label <Text class="wrap">value that wraps</Text> <Text class="badge">3</Text></Text>
    <style>.keep { white-space: nowrap; } .wrap { white-space: normal; } .badge { display: inline-block; }</style>
  </>
}
