// expect: global-EventSource global-FormData
import { Pressable } from '@bake-native/octane';
export function App() @{
  const open = () => new EventSource('https://example.com/live');
  const form = () => new FormData();
  <Pressable onPress={() => { open(); form(); }}>Live</Pressable>
}
