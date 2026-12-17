import { useEffect, useState } from 'octane';
import { Dimensions, Keyboard } from '@bake-native/core';

export function useWindowDimensions() {
  const [dims, setDims] = useState(() => Dimensions.get('window'));
  useEffect(() => {
    const current = Dimensions.get('window');
    setDims((prev) =>
      prev.width === current.width &&
      prev.height === current.height &&
      prev.scale === current.scale &&
      prev.fontScale === current.fontScale
        ? prev
        : current,
    );
    const sub = Dimensions.addEventListener('change', ({ window: w }) => setDims(w));
    return () => sub.remove();
  }, []);
  return dims;
}

export function useKeyboardState() {
  const [kb, setKb] = useState(() => Keyboard.getState());
  useEffect(() => {
    setKb(Keyboard.getState());
    const sub = Keyboard.addListener('change', () => setKb(Keyboard.getState()));
    return () => sub.remove();
  }, []);
  return kb;
}

/**
 * Web `onLayout` observer for Octane views: measures the element box with `ResizeObserver`
 * and delivers React Native's `LayoutChangeEvent`.
 */
export function useWebLayout(elRef, onLayout) {
  useEffect(() => {
    if (typeof onLayout !== 'function' || typeof globalThis.window === 'undefined') return;
    const node = elRef.current;
    if (!node || typeof node.getBoundingClientRect !== 'function') return;
    let prev = null;
    const report = () => {
      const rect = node.getBoundingClientRect();
      const parentRect = node.offsetParent?.getBoundingClientRect?.();
      const x = parentRect ? rect.left - parentRect.left : rect.left;
      const y = parentRect ? rect.top - parentRect.top : rect.top;
      const width = rect.width;
      const height = rect.height;
      if (prev && prev.x === x && prev.y === y && prev.width === width && prev.height === height) return;
      prev = { x, y, width, height };
      onLayout({
        type: 'layout',
        nativeEvent: { layout: { x, y, width, height }, target: null },
      });
    };
    report();
    if (typeof globalThis.ResizeObserver === 'function') {
      const ro = new globalThis.ResizeObserver(report);
      ro.observe(node);
      return () => ro.disconnect();
    }
  }, [onLayout]);
}
