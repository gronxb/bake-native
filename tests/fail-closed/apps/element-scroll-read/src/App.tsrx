// expect: element-ref-member
// target: ios
// A View ref is a ViewRef, which has no scroll offset. Reading it is refused like writing it.
import { View } from '@bake-native/octane';
import { useRef } from 'octane';

export function App() @{
  const box = useRef(null);
  const save = (box) => { box.current.scrollTop++; };
  const read = () => {
    const el = box.current;
    if (!el) return;
    if (import.meta.env.BAKE_TARGET === 'web') el.scrollTop = 0;
    const model = { current: { scrollTop: el.scrollTop } };
    save(model);
    console.log(model.current.scrollTop);
  };
  <View ref={box} onClick={read}>Read scroll</View>
}
