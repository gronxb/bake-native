// Event simulation over BakeNative's real SignalSession event dispatcher.
// Respects disabled state, capture/target/bubble propagation, <label> forwarding,
// checkbox/switch toggling, and text input value changes.
import { isTextFieldRec } from '../signal/input-props.js';
import { currentCheckedOf, isDisabledRec } from './node.js';

function assertNode(node, action) {
  if (!node || !node._rec || !node._context) {
    throw new Error(`fireEvent.${action}(node): expected a TestNode returned by a BakeNative test query.`);
  }
  if (node._rec.destroyed) {
    throw new Error(`fireEvent.${action}(node): target <${node._rec.type}> has been unmounted.`);
  }
  return { rec: node._rec, ctx: node._context };
}

function dispatchRaw(ctx, rec, type, payload = 0, extra = '') {
  const { session, root, elementFn, closeRequestFn, wrapAction } = ctx;
  const run = () => {
    const res = session.dispatchFromNative(root, elementFn, closeRequestFn, rec.key, type, payload, extra);
    session.commitDirect?.();
    return res;
  };
  return wrapAction ? wrapAction(run) : run();
}

function resolvePayload(payload) {
  if (payload == null) return [0, ''];
  if (typeof payload === 'string') return [0, payload];
  if (typeof payload === 'number') return [payload, ''];
  if (typeof payload === 'object') return [0, payload];
  return [0, String(payload)];
}

/**
 * Dispatch a low-level or high-level event onto a virtual `TestNode`.
 */
export function fireEvent(node, type, payload) {
  const { rec, ctx } = assertNode(node, 'dispatch');
  const [numOrZero, extra] = resolvePayload(payload);
  return dispatchRaw(ctx, rec, type, numOrZero, extra);
}

/** Simulate a press/click (respects `disabled` and `aria-disabled`). */
fireEvent.press = function press(node, payload) {
  const { rec, ctx } = assertNode(node, 'press');
  if (isDisabledRec(rec)) return 0;
  const [num, extra] = resolvePayload(payload);
  return dispatchRaw(ctx, rec, 'click', num, extra);
};

fireEvent.click = fireEvent.press;

/** Simulate typing or replacing text in an `<input>`, `<textarea>`, or `<TextInput>`. */
fireEvent.changeText = function changeText(node, text) {
  const { rec, ctx } = assertNode(node, 'changeText');
  if (isDisabledRec(rec)) return 0;
  const value = String(text ?? '');
  const isControlled = rec.props?.value !== undefined && rec.props?.value !== null;
  if (!isControlled && rec.handle) rec.handle.attrs.set('value', value);
  // React maps onChange on text fields to the native `input` event, and signal/events dispatches
  // `textchange` / `valuechange` on `input`. Only emit a follow-up `change` if a dedicated `change`
  // listener exists, using the post-`input` controlled value so rejected edits are never overwritten.
  const r1 = dispatchRaw(ctx, rec, 'input', 0, value);
  if (rec.listeners?.has('change')) {
    const effective = isControlled ? String(rec.props?.value ?? '') : value;
    dispatchRaw(ctx, rec, 'change', 0, effective);
  }
  return r1;
};

fireEvent.type = fireEvent.changeText;

/** Simulate a `change` event (supports text inputs, checkboxes, radios, switches, and selects). */
fireEvent.change = function change(node, valueOrPayload) {
  const { rec, ctx } = assertNode(node, 'change');
  if (isDisabledRec(rec)) return 0;

  if (
    rec.type === 'Switch' ||
    rec.type === 'bake-switch' ||
    rec.type === 'swiftui-toggle' ||
    (rec.type === 'input' && (rec.props?.type === 'checkbox' || rec.props?.type === 'radio'))
  ) {
    const next =
      typeof valueOrPayload === 'boolean'
        ? valueOrPayload
        : valueOrPayload && typeof valueOrPayload === 'object' && 'checked' in valueOrPayload
          ? Boolean(valueOrPayload.checked)
          : !currentCheckedOf(rec);
    const isControlled =
      typeof rec.props?.checked === 'boolean' ||
      ((rec.type === 'Switch' || rec.type === 'bake-switch' || rec.type === 'swiftui-toggle') &&
        typeof rec.props?.value === 'boolean');
    if (!isControlled && rec.handle) rec.handle.attrs.set('checked', String(next));
    return dispatchRaw(ctx, rec, 'change', next ? 1 : 0, { checked: next, value: next });
  }

  if (isTextFieldRec(rec) || rec.type === 'input' || rec.type === 'textarea') {
    const val =
      valueOrPayload && typeof valueOrPayload === 'object' && 'target' in valueOrPayload
        ? String(valueOrPayload.target?.value ?? '')
        : valueOrPayload && typeof valueOrPayload === 'object' && 'value' in valueOrPayload
          ? String(valueOrPayload.value ?? '')
          : String(valueOrPayload ?? '');
    return fireEvent.changeText(node, val);
  }

  const val =
    valueOrPayload && typeof valueOrPayload === 'object' && 'value' in valueOrPayload
      ? String(valueOrPayload.value ?? '')
      : String(valueOrPayload ?? '');
  if (rec.props?.value === undefined && rec.handle) rec.handle.attrs.set('value', val);
  return dispatchRaw(ctx, rec, 'change', 0, val);
};

fireEvent.input = function input(node, value) {
  return fireEvent.changeText(node, value);
};

fireEvent.focus = function focus(node) {
  const { rec, ctx } = assertNode(node, 'focus');
  if (isDisabledRec(rec)) return 0;
  const prevId = ctx.session.activeElementId;
  if (prevId != null && prevId !== rec.id) {
    const prevRec = ctx.session.nodes.get(prevId);
    if (prevRec?.handle) prevRec.handle.focused = false;
  }
  ctx.session.activeElementId = rec.id;
  if (rec.handle) rec.handle.focused = true;
  return dispatchRaw(ctx, rec, 'focus', 0, '');
};

fireEvent.blur = function blur(node) {
  const { rec, ctx } = assertNode(node, 'blur');
  if (ctx.session.activeElementId === rec.id) ctx.session.activeElementId = null;
  if (rec.handle) rec.handle.focused = false;
  return dispatchRaw(ctx, rec, 'blur', 0, '');
};

fireEvent.keyDown = function keyDown(node, init = {}) {
  const { rec, ctx } = assertNode(node, 'keyDown');
  const payload = typeof init === 'string' ? { key: init } : { key: '', ...init };
  return dispatchRaw(ctx, rec, 'keydown', 0, payload);
};

fireEvent.keyUp = function keyUp(node, init = {}) {
  const { rec, ctx } = assertNode(node, 'keyUp');
  const payload = typeof init === 'string' ? { key: init } : { key: '', ...init };
  return dispatchRaw(ctx, rec, 'keyup', 0, payload);
};

fireEvent.submit = function submit(node) {
  const { rec, ctx } = assertNode(node, 'submit');
  return dispatchRaw(ctx, rec, 'submit', 0, '');
};

fireEvent.scroll = function scroll(node, metrics = {}) {
  const { rec, ctx } = assertNode(node, 'scroll');
  const scrollX = metrics.scrollX ?? metrics.x ?? 0;
  const scrollY = metrics.scrollY ?? metrics.y ?? 0;
  const payload = {
    x: scrollX,
    y: scrollY,
    scrollX,
    scrollY,
    contentWidth: metrics.contentWidth ?? 0,
    contentHeight: metrics.contentHeight ?? 0,
  };
  if (rec.handle) {
    rec.handle.scrollX = scrollX;
    rec.handle.scrollY = scrollY;
  }
  return dispatchRaw(ctx, rec, 'scroll', scrollY, payload);
};

fireEvent.layout = function layout(node, rect = {}) {
  const { rec, ctx } = assertNode(node, 'layout');
  const box = {
    x: rect.x ?? 0,
    y: rect.y ?? 0,
    width: rect.width ?? 0,
    height: rect.height ?? 0,
  };
  if (rec.handle) ctx.rects.set(rec.handle, box);
  rec.lastLayout = box;
  return dispatchRaw(ctx, rec, 'layout', 0, box);
};

fireEvent.pointerDown = function pointerDown(node, init = {}) {
  const { rec, ctx } = assertNode(node, 'pointerDown');
  if (isDisabledRec(rec)) return 0;
  return dispatchRaw(ctx, rec, 'pointerdown', 0, { pointerId: 1, ...init });
};

fireEvent.pointerMove = function pointerMove(node, init = {}) {
  const { rec, ctx } = assertNode(node, 'pointerMove');
  return dispatchRaw(ctx, rec, 'pointermove', 0, { pointerId: 1, ...init });
};

fireEvent.pointerUp = function pointerUp(node, init = {}) {
  const { rec, ctx } = assertNode(node, 'pointerUp');
  return dispatchRaw(ctx, rec, 'pointerup', 0, { pointerId: 1, ...init });
};
