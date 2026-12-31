// expect: css-filter-function
// A component of the app gets the style, so its element shows only `props.style`.
import { useState } from 'octane';
import { View } from '@bake-native/octane';
function Glyph(props) @{
  <View style={props.style} />
}
export function App() @{
  const [blur] = useState(0);
  <Glyph style={{ width: 40, height: 40, filter: `blur(${blur}px)` }} />
}
