// expect: (none)
// `inline-block` on nested Text is supported (docs/content/docs/reference/support.mdx).

import { View, Text } from '@bake-native/octane';
export function App() @{
  <>
    <View>Next <Text class="badge">3</Text><Text>More</Text></View>
    <style>.badge { display: inline-block; }</style>
  </>
}
