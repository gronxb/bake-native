// expect: (none)
// target: windows
import { locale, setLocale, Pressable } from '@bake-native/octane';

export function App() @{
  const reset = () => {
    if (import.meta.env.BAKE_TARGET === 'mac') setLocale(null);
  };
  <Pressable onPress={reset}>{locale()}</Pressable>
}
