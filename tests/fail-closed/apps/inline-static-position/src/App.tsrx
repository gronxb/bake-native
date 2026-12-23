// expect: (none)
// `inline-block` on nested Text is supported (docs/content/docs/reference/support.mdx).

import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Text class="row">Label <Text class="badge">3</Text><Text class="pin">x</Text></Text>
    <style>.row { position: relative; } .badge { display: inline-block; } .pin { position: absolute; top: 0; }</style>
  </>
}
