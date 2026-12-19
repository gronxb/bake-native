// expect: global-confirm-sync
// A native prompt() returns a Promise: `const v = prompt(x)` is a Promise.
import { Pressable } from '@bake-native/octane';
export function App() @{
  const rename = () => {
    const name = prompt('Rename item?', 'item');
    console.log(name);
  };
  <Pressable onPress={rename}>Rename</Pressable>
}
