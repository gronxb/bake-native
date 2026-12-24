import { View } from '@bake-native/octane';
import { useState } from 'octane';

// The page of `layout-settle-cases.ts` in core.
export function App({ told, ready }) @{
  const [width, setWidth] = useState(200);
  const [box, setBox] = useState('none');
  ready(setWidth);
  const onLayout = (event) => {
    const { x, y, width: w, height } = event.nativeEvent.layout;
    const now = [x, y, w, height].join();
    told(now);
    setBox(now);
  };

  <View accessibilityLabel={'row ' + width}>
    <View accessibilityLabel={'box ' + width + ' ' + box} onLayout={onLayout} />
  </View>
}
