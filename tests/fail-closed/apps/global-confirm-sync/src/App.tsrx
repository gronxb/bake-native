// expect: global-confirm-sync
// A native confirm() returns a Promise: `if (confirm(x))` would always be true.
import { Pressable } from '@bake-native/octane';
export function App() @{
  const remove = () => {
    if (confirm('Delete this item?')) console.log('deleted');
  };
  <Pressable onPress={remove}>Delete</Pressable>
}
