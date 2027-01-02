import { useRef } from 'octane';
export function Part() @{
  const box = useRef(null);
  <><view class="a"><view ref={box} onClick={() => { box.current?.scrollTo(0); box.current?.closest('a'); }} /><view /></view></>
}
