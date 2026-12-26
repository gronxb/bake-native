import { View } from '@bake-native/octane';
import { useState } from 'octane';

// The page of `layout-loop-cases.ts` in core.
function Box({ name, loops, waits, told, children }) @{
  const [height, setHeight] = useState(40);
  const onLayout = async (event) => {
    told(name, event.nativeEvent.layout.height);
    if (loops !== name) return;
    if (waits) await Promise.resolve();
    setHeight((now) => now + 1);
  };

  <View accessibilityLabel={name + ' ' + height} onLayout={onLayout}>{children}</View>
}

export function App(props) @{
  <Box {...props} name="outer"><Box {...props} name="inner" /></Box>
}
