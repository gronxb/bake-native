function finiteNum(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

export function parseKeyboardObject(raw) {
  let obj = raw;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  return obj;
}

export function normalizeKeyboardPayload(raw, kbState) {
  const obj = parseKeyboardObject(raw);
  if (!obj) return null;
  const state =
    obj.state === 'willShow' ||
    obj.state === 'didShow' ||
    obj.state === 'willHide' ||
    obj.state === 'didHide' ||
    obj.state === 'move'
      ? obj.state
      : finiteNum(obj.height, 0) > 0
        ? 'didShow'
        : 'didHide';
  const height = Math.max(0, finiteNum(obj.height, kbState.height));
  const targetHeight = Math.max(0, finiteNum(obj.targetHeight, height));
  const bottomInset = Math.max(0, finiteNum(obj.bottomInset, kbState.bottomInset));
  const progress = Math.min(1, Math.max(0, finiteNum(obj.progress, height > 0 ? 1 : 0)));
  const duration = Math.max(0, finiteNum(obj.duration, 0));
  const visible =
    typeof obj.visible === 'boolean' ? obj.visible : height > 0 || (state === 'willShow' && targetHeight > 0);
  return Object.freeze({
    visible,
    height,
    targetHeight,
    bottomInset,
    progress,
    duration,
    state,
  });
}

export function hasExplicitEndCoordinates(raw) {
  const obj = parseKeyboardObject(raw);
  const coords = obj?.endCoordinates;
  return !!(
    coords &&
    typeof coords === 'object' &&
    typeof coords.width === 'number' &&
    Number.isFinite(coords.width) &&
    typeof coords.height === 'number' &&
    Number.isFinite(coords.height) &&
    typeof coords.screenX === 'number' &&
    Number.isFinite(coords.screenX) &&
    typeof coords.screenY === 'number' &&
    Number.isFinite(coords.screenY)
  );
}

// React Native `endCoordinates` reports the real keyboard frame in window coordinates
// (including non-zero `screenX` for floating/split keyboards), independent of root overlap.
export function normalizeKeyboardEndCoordinates(raw, next, win) {
  const obj = parseKeyboardObject(raw);
  const coords = obj?.endCoordinates;
  if (hasExplicitEndCoordinates(obj)) {
    return Object.freeze({
      width: Math.max(0, round2(coords.width)),
      height: Math.max(0, round2(coords.height)),
      screenX: round2(coords.screenX),
      screenY: round2(coords.screenY),
    });
  }
  return Object.freeze({
    width: win.width,
    height: next.height,
    screenX: 0,
    screenY: Math.max(0, win.height - next.height),
  });
}

export function webKeyboardFrame(innerH, vv, surfaceRect = null, innerW = 0) {
  const vvH = vv.height || innerH;
  const rawKeyboardHeight = Math.max(0, round2(innerH - vvH - (vv.offsetTop || 0)));
  // Ignore tiny browser chrome / address-bar deltas (< 80px) on desktop/mobile web.
  const keyboardHeight = rawKeyboardHeight >= 80 ? rawKeyboardHeight : 0;
  const visible = keyboardHeight > 0;
  const screenY = visible ? Math.max(0, round2(innerH - keyboardHeight)) : innerH;
  const width = Math.max(0, round2(innerW || vv.width || 0));
  const screenX = Math.max(0, round2(vv.offsetLeft || 0));
  let height = keyboardHeight;
  if (visible && surfaceRect && typeof surfaceRect.bottom === 'number' && Number.isFinite(surfaceRect.bottom)) {
    const surfaceTop =
      typeof surfaceRect.top === 'number' && Number.isFinite(surfaceRect.top) ? Math.max(0, surfaceRect.top) : 0;
    const surfaceBottom = Math.min(surfaceRect.bottom, innerH);
    const surfaceHeight = Math.max(0, surfaceBottom - surfaceTop);
    height = Math.min(surfaceHeight, Math.max(0, round2(surfaceBottom - screenY)));
  }
  return {
    state: visible ? 'didShow' : 'didHide',
    height,
    targetHeight: height,
    bottomInset: 0,
    progress: visible ? 1 : 0,
    duration: 0,
    visible,
    endCoordinates: {
      width,
      height: keyboardHeight,
      screenX,
      screenY,
    },
  };
}

// Reject malformed attributes as an unbind, including updates to a live toolbar.
// Negative offsets remain valid for sticky views.
export function parseKeyboardBinding(value) {
  const parts = value.split(':');
  const [kind, opened, closed = 0] = parts.map(Number);
  if (
    !/^[1-6]$/.test(parts[0]) ||
    parts.length !== (kind === 4 || kind === 5 ? 3 : 2) ||
    !parts
      .slice(1)
      .every((v) => /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) && Number.isFinite(Math.fround(Number(v)))) ||
    (kind === 5 && (opened < 0 || closed < 0))
  )
    return [0, 0, 0];
  return [kind, opened, closed];
}
