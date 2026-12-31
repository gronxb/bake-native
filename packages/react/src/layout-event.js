import { useLayoutEffect, useRef } from 'react';
import { browserFrame } from '@bake-native/core/host';

const web = typeof __BAKE_TARGET__ === 'undefined' ? typeof window !== 'undefined' : __BAKE_TARGET__ === 'web';

export function nativeLayout(host, onLayout) {
  if (typeof onLayout !== 'function') return;
  host.onParentLayout = ({ target, x, y, width, height }) =>
    onLayout({ type: 'layout', nativeEvent: { target, layout: { x, y, width, height } } });
}

const documents = new WeakMap();
const transformKeys = new Set([
  'offset',
  'computedOffset',
  'easing',
  'composite',
  'transform',
  'rotate',
  'scale',
  'translate',
]);

function browserLayout(document) {
  const win = document.defaultView;
  const boxes = new Map();
  let frame = 0;

  function schedule() {
    if (!frame) frame = win.requestAnimationFrame(measure);
  }
  function needsFrame(animation) {
    if (animation.playState !== 'running') return false;
    // A fixed element is out of flow. Transforming it cannot move unrelated boxes
    // in layout coordinates. Keep tracking unknown effects and mixed keyframes.
    const effect = animation.effect;
    const target = effect?.target;
    if (!target || !effect.getKeyframes || win.getComputedStyle(target).position !== 'fixed') return true;
    for (const box of boxes.keys()) if (target.contains(box)) return true;
    return effect.getKeyframes().some((keyframe) => Object.keys(keyframe).some((key) => !transformKeys.has(key)));
  }
  function measure() {
    frame = 0;
    const changes = [];
    for (const [box, observer] of boxes) {
      const parent = box.parentElement;
      if (!parent) continue;
      const { x, y, width, height } = browserFrame(box, parent);
      const last = observer.last;
      if (last && x === last.x && y === last.y && width === last.width && height === last.height) continue;
      observer.last = { x, y, width, height };
      changes.push([box, observer]);
    }
    for (const [box, observer] of changes) {
      if (boxes.get(box) === observer)
        observer.deliver({ type: 'layout', nativeEvent: { target: null, layout: { ...observer.last } } });
    }
    if (boxes.size && document.getAnimations().some(needsFrame)) schedule();
  }

  // A sibling can move a box without resizing it. Observe layout inputs and coalesce their
  // notifications into one read per box. An idle document needs no animation frames.
  const resize = new win.ResizeObserver(schedule);
  const mutations = new win.MutationObserver(schedule);
  mutations.observe(document, { subtree: true, attributes: true, characterData: true, childList: true });
  const events = [
    'load',
    'resize',
    'animationstart',
    'transitionrun',
    'transitionend',
    'animationend',
    // A focus, hover or press selector can resize a sibling without mutating the DOM.
    'focusin',
    'focusout',
    'pointerover',
    'pointerout',
    'pointerdown',
    'pointerup',
    'pointercancel',
    'keydown',
    'keyup',
  ];
  for (const name of events) win.addEventListener(name, schedule, true);
  document.fonts.addEventListener('loadingdone', schedule);
  return {
    observe(box, deliver) {
      boxes.set(box, { deliver, last: null });
      resize.observe(box, { box: 'border-box' });
      schedule();
      return () => {
        resize.unobserve(box);
        boxes.delete(box);
        if (boxes.size) return;
        resize.disconnect();
        mutations.disconnect();
        for (const name of events) win.removeEventListener(name, schedule, true);
        document.fonts.removeEventListener('loadingdone', schedule);
        win.cancelAnimationFrame(frame);
        documents.delete(document);
      };
    },
  };
}

// `tag` changes when the host gets another element, which then needs a listener of its own.
function useWebLayout(host, onLayout, tag) {
  const layoutRef = useRef(null);
  // ScrollView already owns the element ref for its imperative scroll handle.
  const element = host.ref ?? layoutRef;
  const listener = useRef(onLayout);
  useLayoutEffect(() => {
    listener.current = onLayout;
  }, [onLayout]);
  const enabled = typeof onLayout === 'function';
  useLayoutEffect(() => {
    if (!enabled) return;
    const box = element.current;
    const doc = box.ownerDocument;
    let group = documents.get(doc);
    if (!group) {
      group = browserLayout(doc);
      documents.set(doc, group);
    }
    return group.observe(box, (event) => listener.current(event));
  }, [enabled, element, tag]);
  if (enabled) host.ref = element;
}

export const useHostLayout = web ? useWebLayout : nativeLayout;
