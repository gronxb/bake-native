import { host } from '@bake-native/core';
import { View, type ViewRef } from '@bake-native/react';
import { useEffect, useRef } from 'react';
import './styles.css';

const MOVED = Array.from({ length: 20 }, (_, i) => i);
const STILL = Array.from({ length: 200 }, (_, i) => i);

/** 200 views that never change, and 20 that the host event `move` moves without a commit. */
export default function App() {
  const views = useRef<(ViewRef | null)[]>([]);
  useEffect(
    () =>
      host.on('move', (value: unknown) => {
        for (const view of views.current) view?.setTransform(Number(value), 0);
      }),
    [],
  );
  return (
    <View>
      {MOVED.map((i) => (
        <View
          key={i}
          ref={(view: ViewRef | null) => {
            views.current[i] = view;
          }}
          style={{ width: 40, height: 4, backgroundColor: '#2563eb' }}
        />
      ))}
      {STILL.map((i) => (
        <View key={i} style={{ height: 2, backgroundColor: '#93c5fd' }} />
      ))}
    </View>
  );
}
