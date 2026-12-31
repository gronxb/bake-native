// expect: image-svg-text
// target: web
// A bundled SVG file with text (#580).
import { Image } from '@bake-native/octane';
export function App() @{
  <Image source="./chart.svg" alt="Visits" />
}
