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
    const [, render] = useReducer((n) => n + 1, 0);
    const { style: snapshot, bindings, readOpacity, readTransform } = resolveAnimatedStyle(style);
    for (const [key, value] of Object.entries(props)) {
      if (!isAnimated(value)) continue;
      props[key] = value.__getValue();
      bindings.set(value._source, { render: true, initial: value._source.__getValue() });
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
        if (binding.initial !== source.__getValue()) write();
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
