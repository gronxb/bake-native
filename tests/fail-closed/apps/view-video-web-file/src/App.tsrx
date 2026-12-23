// expect: (none)
// A <video> in a .web.tsrx file: native builds Clip.native.tsrx instead.
import { Clip } from './Clip';

export function App() @{
  <Clip />
}
