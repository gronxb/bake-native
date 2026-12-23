// expect: markup-spread

import { View } from '@bake-native/octane';
export function App() @{
  const rest = globalThis.__bakeProps ?? {};
  // bake-allow aot-control-flow -- the spread is what this fixture checks: the native build error for it
  <View {...rest}>Spread</View>
}
