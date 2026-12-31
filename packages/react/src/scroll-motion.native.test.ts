import { createElement, useState } from 'react';
import { motionCases } from '../../core/test/scroll-motion-cases.ts';
import { reactRenderer } from './native-reconciler.js';
import { ScrollView } from './index.js';

function App({ first, ready }: any) {
  const [props, set] = useState(first);
  ready(set);
  return createElement(ScrollView, props);
}
motionCases(reactRenderer, App);
