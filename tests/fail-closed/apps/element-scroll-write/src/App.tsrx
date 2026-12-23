// expect: element-ref-member
// target: ios
// A View ref is a ViewRef, which has no scroll offset.
import { View } from '@bake-native/octane';
import { useRef } from 'octane';

export function App() @{
  const box = useRef(null);
  const reset = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = 0;
    el['scrollLeft'] += 1;
  };
  <View ref={box} onClick={reset}>Reset scroll</View>
}
