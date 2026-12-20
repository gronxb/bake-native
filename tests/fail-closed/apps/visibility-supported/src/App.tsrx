// expect: (none)
// bake: yes
// document.visibilityState in the first render (always "visible") and a visibilitychange listener.
import { useEffect, useState } from 'octane';
import { Text } from '@bake-native/octane';
export function App() @{
  const [state, setState] = useState(document.visibilityState);
  useEffect(() => {
    const changed = () => setState(document.hidden ? 'hidden' : 'visible');
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  <Text>{state}</Text>
}
