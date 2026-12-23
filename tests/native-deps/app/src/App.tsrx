import { useEffect } from 'octane';
import { NativeModuleRegistry, Text } from '@bake-native/octane';

export function App() @{
  useEffect(() => { NativeModuleRegistry.getEnforcing('Core').ping(); }, []);
  <Text>{'native deps'}</Text>
}
