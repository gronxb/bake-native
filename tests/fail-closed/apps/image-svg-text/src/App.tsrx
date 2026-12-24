// expect: image-svg-text
// A bundled SVG file with text (#580).
import { Image } from '@bake-native/octane';
export function App() @{
  <Image source="./chart.svg" alt="Visits" />
}
