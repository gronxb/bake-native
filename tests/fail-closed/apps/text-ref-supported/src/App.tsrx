// expect: (none)
// Text takes a ref, as View does (its ViewRef: setTransform, setOpacity).
import { useRef } from 'octane';
import { Text } from '@bake-native/octane';

export function App() @{
  const label = useRef(null);
  <Text ref={label}>Hello</Text>
}
