// expect: (none)
// Modules called only in a web branch (dead on native, tree-shaken) build clean on native targets,
// with no native/ module for them.
import { NativeModuleRegistry, Pressable } from '@bake-native/octane';

const WEB = import.meta.env.BAKE_TARGET === 'web';

export function App() @{
  const copy = () => { if (WEB) NativeModuleRegistry.getEnforcing('Clipboard').writeText('web only'); };
  const open = () => { if (import.meta.env.BAKE_TARGET === 'web') NativeModuleRegistry.getEnforcing('Linking').openURL('https://example.com'); };
  <Pressable onPress={() => { copy(); open(); }}>Go</Pressable>
}
