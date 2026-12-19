import { createElement, forwardRef, useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { Transform } from '@bake-native/core';
import { Image, Text, View, WritableImage, WritableText } from './primitives.js';
import {
  AnimatedValue,
  Easing,
  decay,
  delay,
  loop,
  parallel,
  resolveAnimatedStyle,
  sequence,
  spring,
  stagger,
  timing,
} from './animated-core.js';
import { isAnimated } from './animated-values.js';

function createAnimatedComponent(Component) {
  const Target = Component === Text ? WritableText : Component === Image ? WritableImage : Component;
  return forwardRef(function AnimatedComponent({ style, ...props }, forwardedRef) {
    const ref = useRef(null);
    const previous = useRef({});
    const [, render] = useReducer((n) => n + 1, 0);
    const {
      style: snapshot,
      bindings,
      opacityBinding,
      transformBinding,
      readOpacity,
      readTransform,
    } = resolveAnimatedStyle(style);
    for (const [key, value] of Object.entries(props)) {
      if (!isAnimated(value)) continue;
      props[key] = value.__getValue();
      const source = value._source;
      if (!bindings.has(source)) bindings.set(source, { initial: source.__getValue() });
      bindings.get(source).render = true;
    }
    const attach = useCallback(
      (node) => {
        ref.current = node;
        const cleanup = typeof forwardedRef === 'function' ? forwardedRef(node) : undefined;
        if (forwardedRef && typeof forwardedRef !== 'function') forwardedRef.current = node;
        return () => {
          ref.current = null;
          if (typeof cleanup === 'function') cleanup();
          else if (typeof forwardedRef === 'function') forwardedRef(null);
          else if (forwardedRef) forwardedRef.current = null;
        };
      },
      [forwardedRef],
    );
    useLayoutEffect(() => {
      // Direct writes bypass React's snapshot. Reconcile them even when a
      // replacement, static value or removal produces no React style diff.
      const node = ref.current;
      const old = previous.current;
      previous.current = { opacityBinding, transformBinding };
      if (old.opacityBinding && old.opacityBinding !== opacityBinding) node?.setOpacity?.(readOpacity());
      if (old.transformBinding && old.transformBinding !== transformBinding) {
        const next = readTransform();
        if (next instanceof Transform) node?.setTransform?.(next);
      }
      const remove = [];
      for (const [source, binding] of bindings) {
        function write() {
          const node = ref.current;
          if (binding.render || (binding.opacity && !node?.setOpacity) || (binding.transform && !node?.setTransform)) {
            render();
            return;
          }
          if (binding.opacity && node.setOpacity(readOpacity()) === false) return render();
          if (binding.transform) {
            const next = readTransform();
            if (!(next instanceof Transform) || node.setTransform(next) === false) render();
          }
        }
        remove.push(source._subscribe(write));
        if (!Object.is(binding.initial, source.__getValue())) write();
      }
      return () => remove.forEach((unsubscribe) => unsubscribe());
    });
    return createElement(Target, { ...props, style: snapshot, ref: attach });
  });
}

export const Animated = {
  Value: AnimatedValue,
  Easing,
  timing,
  spring,
  decay,
  parallel,
  sequence,
  stagger,
  delay,
  loop,
  View: /* @__PURE__ */ createAnimatedComponent(View),
  Text: /* @__PURE__ */ createAnimatedComponent(Text),
  Image: /* @__PURE__ */ createAnimatedComponent(Image),
  createAnimatedComponent,
};
