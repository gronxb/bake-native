import { useRef } from 'react';
import type { LayoutChangeEvent } from '@bake-native/react';

export type Rect = { x: number; y: number; width: number; height: number };

// Keep one layout listener per row even when the virtual list rebinds it.
export function useRect(onRect: (rect: Rect) => void) {
  const latest = useRef(onRect);
  latest.current = onRect;
  const handler = useRef((e: LayoutChangeEvent) => latest.current(e.nativeEvent.layout));
  return { onLayout: handler.current };
}
