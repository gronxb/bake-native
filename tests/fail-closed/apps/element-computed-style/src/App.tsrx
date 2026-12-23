// expect: element-computed-style
import { View } from '@bake-native/octane';
import { useRef } from 'octane';

export function App() @{
  const box = useRef(null);
  const read = () => console.log(getComputedStyle(box.current).color);
  <View ref={box} onClick={read}>{'Read the color'}</View>
}
