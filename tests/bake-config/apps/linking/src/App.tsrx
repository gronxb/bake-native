import { NativeModuleRegistry, Pressable, Text } from '@bake-native/octane';

export function App() @{
  <Pressable onPress={() => NativeModuleRegistry.getEnforcing('Linking').openURL('https://example.com')}>
    <Text>Open</Text>
  </Pressable>
}
