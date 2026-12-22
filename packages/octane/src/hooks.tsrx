import { createContext, useContext, useEffect, useState } from 'octane';
import { Dimensions, Keyboard } from '@bake-native/core';
import { browserFrame } from '@bake-native/core/host';
import { createRootHook } from './root-context.js';

export const useAlert = createRootHook(createContext, useContext, 'alert');
export const useAppState = createRootHook(createContext, useContext, 'appState');

export function useWindowDimensions() {
  const [dims, setDims] = useState(() => Dimensions.get('window'));
  useEffect(() => {
    const sync = (next) =>
      setDims((prev) =>
        prev.width === next.width &&
        prev.height === next.height &&
        prev.scale === next.scale &&
        prev.fontScale === next.fontScale
          ? prev
          : next,
      );
    sync(Dimensions.get('window'));
    const sub = Dimensions.addEventListener('change', ({ window: w }) => sync(w));
    return () => sub.remove();
  }, []);
  return dims;
}

export function useKeyboardState() {
  return useKeyboardFrame(true, false);
}

// Explicit views bind to Doc. Scrollers and toolbars observe only mounting and settlement.
export function useKeyboardFrame(enabled, component, phases = false) {
  const direct = component && typeof globalThis.__bn?.bindKeyboard === 'function';
  const [kb, setKb] = useState(() => Keyboard.getState());
  useEffect(() => {
    if (!enabled || (direct && !phases)) return;
    const sync = () => setKb(Keyboard.getState());
    sync();
    const names = direct ? ['keyboardWillShow', 'keyboardWillHide', 'keyboardDidShow', 'keyboardDidHide'] : ['change'];
    const subs = names.map((name) => Keyboard.addListener(name, sync));
    return () => subs.forEach((sub) => sub.remove());
  }, [enabled, direct, phases]);
  return component ? { kb, direct } : kb;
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
      if (!node.parentElement) return;
      const { x, y, width, height } = browserFrame(node, node.parentElement);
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
      ro.observe(node, { box: 'border-box' });
      return () => ro.disconnect();
    }
  }, [onLayout]);
}
