// User-facing unit & component testing utilities for BakeNative React apps (`@bake-native/testing-react`).
// Runs components virtually against BakeNative's real Signal Engine and reconciler in Node.js —
// zero browser, zero jsdom, zero device, and zero test-runner dependencies.
import { createElement, isValidElement } from 'react';
import { createTestHarness } from '@bake-native/core/host';
import { reactRenderer } from '@bake-native/react/renderer';

function TestRoot({ element, Wrapper }) {
  return Wrapper ? createElement(Wrapper, null, element) : element;
}

const harness = createTestHarness(reactRenderer, {
  resolveRenderTarget(target, options = {}) {
    const element = isValidElement(target)
      ? target
      : typeof target === 'function'
        ? createElement(target, options.props ?? {})
        : target;
    return {
      Component: TestRoot,
      props: { element, Wrapper: options.wrapper ?? null },
    };
  },
});

/**
 * Flush synchronous & asynchronous state updates and effects produced by `callback`.
 */
export async function act(callback) {
  const result = await callback();
  await harness.flushMicrotasks(3);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await harness.flushMicrotasks(2);
  return result;
}

export const {
  render,
  screen,
  within,
  fireEvent,
  waitFor,
  flushMicrotasks,
  cleanup,
  mockNativeModule,
  restoreNativeMocks,
  emitHostEvent,
} = harness;
