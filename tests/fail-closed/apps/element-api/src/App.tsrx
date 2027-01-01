// expect: element-ref-member, view-prop-unknown
// A View ref is a ViewRef, not a DOM element: `view-ref-supported` has what it offers.
import { View } from '@bake-native/octane';
import { useRef, useState } from 'octane';

export function App() @{
  const box = useRef(null);
  const [rect, setRect] = useState('');
  const measure = () => {
    const el = box.current;
    const r = el.getBoundingClientRect();
    const name = getComputedStyle(el).animationName;
    const focused = document.activeElement === el;
    el.focus();
    setRect(r.width + 'x' + r.height + ' ' + el.offsetTop + ' ' + name + ' ' + focused);
  };
  <View>
    <View ref={box} tabIndex={-1}>{rect}</View>
    <View inert={true}><View>Hidden from focus</View></View>
    <View autoFocus={true} onClick={measure}>Measure</View>
  </View>
}
