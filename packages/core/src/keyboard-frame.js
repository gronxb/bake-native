function finiteNum(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function normalizeKeyboardPayload(raw, kbState) {
  let obj = raw;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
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

export function webKeyboardFrame(innerH, vv) {
  const vvH = vv.height || innerH;
  const rawOverlap = Math.max(0, Math.round((innerH - vvH - (vv.offsetTop || 0)) * 100) / 100);
  // Ignore tiny browser chrome / address-bar deltas (< 80px) on desktop/mobile web.
  const height = rawOverlap >= 80 ? rawOverlap : 0;
  return {
    state: height > 0 ? 'didShow' : 'didHide',
    height,
    targetHeight: height,
    bottomInset: 0,
    progress: height > 0 ? 1 : 0,
    duration: 0,
    visible: height > 0,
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
