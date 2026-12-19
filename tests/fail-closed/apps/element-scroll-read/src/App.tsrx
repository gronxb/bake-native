// expect: (none)
// target: ios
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
  <bake-container ref={box} onClick={read}>Read scroll</bake-container>
}
