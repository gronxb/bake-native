import { createElement as h, useState } from 'react';
import { layoutLoopCases, type PageProps } from '../../core/test/layout-loop-cases.ts';
import { View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The page of `layout-loop-cases.ts` in core.
function Box({ name, loops, waits, told, children }: PageProps & { name: string; children?: any }) {
  const [height, setHeight] = useState(40);
  const onLayout = async (event: any) => {
    told(name, event.nativeEvent.layout.height);
    if (loops !== name) return;
    if (waits) await Promise.resolve();
    setHeight((now) => now + 1);
  };
  return h(View, { accessibilityLabel: `${name} ${height}`, onLayout }, children);
}
const App = (props: PageProps) => h(Box, { ...props, name: 'outer' }, h(Box, { ...props, name: 'inner' }));
layoutLoopCases(reactRenderer, App, { taskAfterAwait: true });
