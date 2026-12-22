import { createContext, useContext, useEffect, useInsertionEffect, useRef, useState } from 'octane';
import { Dimensions, Keyboard } from '@bake-native/core';
import { browserFrame, checkWebPressableDisplay } from '@bake-native/core/host';
import { createRootHook } from './root-context.js';
import { StyledElement, webStyle } from './web-style.js';

export const useAlert = createRootHook(createContext, useContext, 'alert');
export const useAppState = createRootHook(createContext, useContext, 'appState');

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

/**
 * The `{ ref, style }` for a DOM element whose style is a signal. Call it only for such a style: a
 * plain one takes no hook. When the style becomes plain, the element's ref changes and stops this.
 */
export function useDomStyle(style, ref) {
  const styled = useRef(null);
  const element = (styled.current ??= new StyledElement());
  const web = webStyle(style);
  web.update();
  const version = web.version;
  useInsertionEffect(() => {
    element.follow(web, version);
  }, [web]);
  return { ref: element.ref(ref), style: web.style };
}

/** Dev-only web check for non-flex/non-grid `display` on `<Pressable>` (re-checks on class or inline display change). */
export function useWebPressableDisplay(elRef, className, styleDisplay) {
  const classKey = typeof className === 'string' ? className : '';
  useEffect(() => {
    if (typeof __BAKE_DEV__ !== 'undefined' && !__BAKE_DEV__) return;
    checkWebPressableDisplay(elRef.current, classKey);
  }, [classKey, styleDisplay]);
}
