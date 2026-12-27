import { STYLE_KEY, UNIT_AUTO, UNIT_PERCENT, UNIT_UNSET } from './style-keys.js';
import { resolveSignalTag } from './tags.js';

/** The native node of a `swiftui-*` element that has one: a host, or a `swiftui-bakeview` (its own View). */
export function swiftUiTag(type, native) {
  if (!native) throw new Error('BakeNative fail-closed: ' + type + ' is drawn by SwiftUI, on iOS only');
  return resolveSignalTag(type === 'swiftui-bakeview' ? 'View' : type);
}

export function dispatchSwiftUiEvent(host, suiTarget, parsedPayload, root, elementFn, externalRefListenerRunner) {
  if (host?.type !== 'swiftui-host' || (suiTarget.subtreeRoot || suiTarget) !== host) return 0;
  const evName = String(parsedPayload?.event || '').toLowerCase();
  if (!evName) return 0;
  // Before the listeners run: a tree that one of them causes is the answer already.
  if (parsedPayload.change > 0) host.swiftUiAnswered = parsedPayload.change;
  host.swiftUiTold = false;
  const evPayload =
    parsedPayload && typeof parsedPayload.payload === 'object' && parsedPayload.payload !== null
      ? parsedPayload.payload
      : {};
  const matchTypes = [evName];
  if (evName === 'click') matchTypes.push('press');
  else if (evName === 'press') matchTypes.push('click');
  else if (evName === 'focus') matchTypes.push('focusin');
  else if (evName === 'blur') matchTypes.push('focusout');
  const targetEl = elementFn(suiTarget.id);
  let stopped = false;
  let immediate = false;
  let prevented = false;
  let handledSui = false;
  const event = {
    ...evPayload,
    type: evName === 'press' ? 'click' : evName,
    target: targetEl,
    currentTarget: targetEl,
    eventPhase: 2,
    timeStamp: Date.now(),
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      stopped = true;
      immediate = true;
      event.__immediate = true;
    },
    persist() {},
    nativeEvent: null,
  };
  event.nativeEvent = event;
  const runSwiftUi = () => {
    const fired = new Set();
    if (suiTarget.listeners) {
      for (let t = 0; t < matchTypes.length; t++) {
        const set = suiTarget.listeners.get(matchTypes[t]);
        if (!set) continue;
        for (const lid of [...set]) {
          if (immediate) break;
          if (fired.has(lid)) continue;
          fired.add(lid);
          handledSui = true;
          root.dispatchEvent(lid, event);
        }
      }
    }
    if (suiTarget.refListeners && !immediate) {
      for (let t = 0; t < matchTypes.length; t++) {
        const set = suiTarget.refListeners.get(matchTypes[t]);
        if (!set) continue;
        for (const fn of [...set]) {
          if (immediate) break;
          handledSui = true;
          if (typeof fn === 'function') fn.call(targetEl, event);
          else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(event);
        }
      }
    }
    if (externalRefListenerRunner && !immediate) {
      for (let t = 0; t < matchTypes.length; t++) {
        if (immediate) break;
        if (suiTarget.refListenerKeys?.has(matchTypes[t])) handledSui = true;
        externalRefListenerRunner(suiTarget.id, matchTypes[t], event);
      }
    }
  };
  try {
    if (root?.eventScope) root.eventScope('discrete', runSwiftUi);
    else runSwiftUi();
  } finally {
    event.currentTarget = null;
    event.eventPhase = 0;
  }
  return (handledSui ? 1 : 0) | (prevented ? 2 : 0);
}

/** Whether the app gives a prop: one that is left out belongs to the control. `selection: null` of a `Picker` is no choice. */
export function givesSwiftUiProp(type, key, value) {
  return value === null ? type === 'swiftui-picker' && key === 'selection' : value !== undefined;
}

function serializeSwiftUiProps(type, props) {
  const out = {};
  if (!props) return out;
  for (const k in props) {
    if (k === 'style' || k === 'class' || k === 'className' || k === 'children' || k === 'key' || k === 'ref') {
      continue;
    }
    const v = props[k];
    if (!givesSwiftUiProp(type, k, v) || typeof v === 'function' || typeof v === 'symbol') continue;
    out[k] = v;
  }
  return out;
}

function isExplicitFixedDim(entry) {
  return entry != null && entry.unit !== UNIT_AUTO && entry.unit !== UNIT_PERCENT && entry.unit !== UNIT_UNSET;
}

function serializeSwiftUiNode(rec) {
  const kind = rec.type.startsWith('swiftui-') ? rec.type.slice(8) : rec.type;
  const props = serializeSwiftUiProps(rec.type, rec.props);
  if (kind === 'bakeview') {
    const contentChild = rec.children.length === 1 && rec.children[0].type !== '#text' ? rec.children[0] : null;
    if (
      isExplicitFixedDim(rec.styleMap?.get(STYLE_KEY.width)) ||
      isExplicitFixedDim(contentChild?.styleMap?.get(STYLE_KEY.width))
    ) {
      props.hasExplicitWidth = true;
    }
    return { id: rec.id, kind, props, text: '', children: [] };
  }
  let text = '';
  const children = [];
  for (let i = 0; i < rec.children.length; i++) {
    const child = rec.children[i];
    if (child.destroyed || child.hiddenState) continue;
    if (child.type === '#text') {
      text += child.textValue || '';
    } else {
      children.push(serializeSwiftUiNode(child));
    }
  }
  if (kind === 'host') text = '';
  return { id: rec.id, kind, props, text, children };
}

export function flushDirtySwiftUis(bn, dirtySwiftUis) {
  if (dirtySwiftUis.size === 0) return;
  for (const suiRec of dirtySwiftUis) {
    if (!suiRec.handle || suiRec.destroyed) continue;
    const json = JSON.stringify(serializeSwiftUiNode(suiRec));
    if (json !== suiRec.lastSwiftUiPayload) sendSwiftUiTree(bn, suiRec, json);
  }
  dirtySwiftUis.clear();
}

/**
 * Sends a host its tree with `answered`, the number of the last value change that the app has heard. The host keeps
 * the value of a later one. Until a first change the tree has no number.
 */
export function sendSwiftUiTree(bn, host, json = JSON.stringify(serializeSwiftUiNode(host))) {
  const { swiftUiAnswered: answered } = host;
  bn.customPayload(host.handle, answered ? `${json.slice(0, -1)},"answered":${answered}}` : json);
  host.lastSwiftUiPayload = json;
  host.swiftUiTold = true;
}
