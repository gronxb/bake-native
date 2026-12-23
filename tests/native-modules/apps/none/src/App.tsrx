// modules: (none)
// Mentions a module without calling it: nothing is linked.
import { NativeModuleRegistry, Text } from '@bake-native/octane';

export const unused = () => NativeModuleRegistry;

export function App() @{
  <Text>{'No modules'}</Text>
}
