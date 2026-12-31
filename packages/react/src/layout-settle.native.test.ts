import { createElement as h, useState } from 'react';
import { layoutSettleCases, type PageProps } from '../../core/test/layout-settle-cases.ts';
import { View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The page of `layout-settle-cases.ts` in core.
function App({ told, ready }: PageProps) {
  const [width, setWidth] = useState(200);
  const [box, setBox] = useState('none');
  ready(setWidth);
  const onLayout = (event: any) => {
    const { x, y, width: w, height } = event.nativeEvent.layout;
    const now = [x, y, w, height].join();
    told(now);
    setBox(now);
  };
  return h(
    View,
    { accessibilityLabel: `row ${width}` },
    h(View, { accessibilityLabel: `box ${width} ${box}`, onLayout }),
  );
}
layoutSettleCases(reactRenderer, App);
