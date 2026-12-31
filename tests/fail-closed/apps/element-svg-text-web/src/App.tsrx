// expect: element-text
// target: web
// SVG text is not drawn: Text goes over the SVG (#580). What inline SVG does draw: svg-supported.
import { View } from '@bake-native/octane';
export function App() @{
  <View>
    <svg viewBox="0 0 120 80" width="120" height="80">
      <text x="60" y="76" textAnchor="middle" dominantBaseline="alphabetic" fontSize="8">Weekly <tspan dx="2" fontWeight="bold">+12%</tspan></text>
    </svg>
  </View>
}
