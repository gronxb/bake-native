// expect: (none)
// Element APIs build for native targets: element handles from refs, document.activeElement,
// getComputedStyle (a supported subset) and the inert / autoFocus attributes.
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
  <bake-container>
    <bake-container ref={box} tabIndex={-1}>{rect}</bake-container>
    <bake-container inert={true}><bake-container>Hidden from focus</bake-container></bake-container>
    <bake-container autoFocus={true} onClick={measure}>Measure</bake-container>
  </bake-container>
}
