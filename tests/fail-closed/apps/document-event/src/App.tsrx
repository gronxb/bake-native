// expect: document-event
// The native document dispatches only visibilitychange.
import { useEffect } from 'octane';
import { Text } from '@bake-native/octane';
export function App() @{
  useEffect(() => {
    const close = () => console.log('escape');
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('visibilitychange', close);
  }, []);
  <Text>Press Escape</Text>
}
