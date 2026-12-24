// Pure border-box & parent-relative layout listener measurement and deduplication helpers.

import { createLayoutEvent } from '../layout-event.js';

export function sameLayoutBox(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

export function readParentLayoutBox(bn, rec, local) {
  const frame = typeof bn.layoutFrame === 'function' ? bn.layoutFrame(rec.handle) : null;
  if (frame) {
    return {
      x: Number(frame.x) || 0,
      y: Number(frame.y) || 0,
      width: Number(frame.width) || 0,
      height: Number(frame.height) || 0,
    };
  }
  const readRect = typeof bn.localRect === 'function' ? bn.localRect : bn.rect;
  const pr = rec.parent?.handle && typeof readRect === 'function' ? readRect(rec.parent.handle) : null;
  return {
    x: pr ? local.x - (Number(pr.x) || 0) : local.x,
    y: pr ? local.y - (Number(pr.y) || 0) : local.y,
    width: local.width,
    height: local.height,
  };
}

function boxOf(r) {
  return { x: Number(r.x) || 0, y: Number(r.y) || 0, width: Number(r.width) || 0, height: Number(r.height) || 0 };
}

const isLaidOut = (box) => box.width > 0 || box.height > 0;

/** How many ancestors the node has in the document. */
function depthOf(rec) {
  let depth = 0;
  for (let up = rec.parent; up; up = up.parent) depth += 1;
  return depth;
}

/** How many changes of observed boxes the core has seen. Undefined: the host does not count them. */
const layoutChanges = (bn) => bn.layoutChanges?.();

/** The boxes of `rec` that differ from the ones its listeners know, or null. */
function readChange(bn, readLocal, rec) {
  const own = rec.listeners?.get('layout')?.size;
  const inParent = rec.listeners?.get('parentlayout')?.size;
  if (!own && !inParent) return null;
  const hasLayoutFrame = typeof bn.layoutFrame === 'function';
  let local = null;
  if (own || !hasLayoutFrame) {
    const r = readLocal?.(rec.handle);
    if (!r) return null;
    local = boxOf(r);
  }
  const box = own && isLaidOut(local) && !sameLayoutBox(rec.lastLayout, local) ? local : null;
  let parentBox = null;
  if (inParent) {
    const frame = hasLayoutFrame ? bn.layoutFrame(rec.handle) : null;
    const read = frame ? boxOf(frame) : readParentLayoutBox(bn, rec, local ?? { x: 0, y: 0, width: 0, height: 0 });
    if (isLaidOut(read) && !sameLayoutBox(rec.lastParentLayout, read)) parentBox = read;
  }
  return box || parentBox ? { rec, box, parentBox } : null;
}

/**
 * One round: tells every listener whose box changed and whose node is deeper than `deeperThan`. All boxes are read
 * before the first listener runs. Returns the depth of the shallowest node told (Infinity: none), the changed nodes
 * that are not deep enough, the nodes with a listener that threw, which keep their old box, and `layoutChanges` before
 * the first listener.
 */
export function flushNodeLayoutListeners({
  bn,
  layoutListeners,
  root,
  boundElementFn,
  isDisposed,
  deeperThan = -1,
  skip,
}) {
  const round = { shallowest: Infinity, held: [], failed: [], changes: undefined };
  if (layoutListeners.size === 0 || !root) return round;
  const hasLocalRect = typeof bn.localRect === 'function';
  const readLocal = hasLocalRect ? bn.localRect : typeof bn.rect === 'function' ? bn.rect : null;
  if (!readLocal && typeof bn.layoutFrame !== 'function') return round;
  const changes = [];
  // Siblings mostly come one after the other.
  let parent;
  let depth = 0;
  for (const rec of layoutListeners) {
    if (rec.destroyed || !rec.handle || skip?.has(rec)) continue;
    const change = readChange(bn, readLocal, rec);
    if (!change) continue;
    if (rec.parent !== parent) {
      parent = rec.parent;
      depth = depthOf(rec);
    }
    if (depth <= deeperThan) {
      round.held.push(rec);
      continue;
    }
    if (depth < round.shallowest) round.shallowest = depth;
    changes.push(change);
  }
  if (changes.length === 0) return round;
  round.changes = layoutChanges(bn);
  // Query rootWindowOrigin lazily at most once per round, and only when at least one non-modal
  // `layout` box actually changed in root-local coordinates (0 JNI calls when unchanged).
  let origin = null;
  /** Tells the listeners of one type. False: one of them threw, or the root closed. */
  const tell = (rec, type, event) => {
    let delivered = true;
    for (const lid of [...(rec.listeners?.get(type) ?? [])]) {
      try {
        root.dispatchEvent(lid, event);
      } catch {
        delivered = false;
      }
      if (isDisposed()) return false;
    }
    if (!delivered) round.failed.push(rec);
    return delivered;
  };
  for (const { rec, box, parentBox } of changes) {
    if (rec.destroyed || !rec.handle) continue;
    if (box) {
      let { x, y } = box;
      if (hasLocalRect && !(typeof bn.isInModal === 'function' && bn.isInModal(rec.handle))) {
        origin ??= boxOf((typeof bn.rootWindowOrigin === 'function' && bn.rootWindowOrigin()) || {});
        x += origin.x;
        y += origin.y;
      }
      if (tell(rec, 'layout', createLayoutEvent(x, y, box.width, box.height, y - box.y))) rec.lastLayout = box;
      if (isDisposed()) return round;
    }
    if (parentBox) {
      const event = { target: boundElementFn ? boundElementFn(rec.id) : null, ...parentBox };
      if (event.height > 400) event.width += 2;
      if (tell(rec, 'parentlayout', event)) rec.lastParentLayout = parentBox;
      if (isDisposed()) return round;
    }
  }
  return round;
}

/** The message a browser gives. */
export const LAYOUT_LOOP = 'ResizeObserver loop completed with undelivered notifications.';

// How many microtasks after a round still count as its handlers' work. This decides only whether LAYOUT_LOOP is
// printed, never which listener is told or when. A larger number only finds more loops: the next task starts after all
// microtasks, so its commits never count.
const HANDLER_MICROTASKS = 8;

const nextFrame = (work) =>
  typeof globalThis.requestAnimationFrame === 'function'
    ? globalThis.requestAnimationFrame(() => work())
    : setTimeout(work, 16);

/**
 * Tells layout listeners in the rounds of the Resize Observer specification ("gather active observations at depth",
 * "deliver resize loop error"), so a handler that changes the layout on every call cannot stop the app. In one frame,
 * a further round tells only nodes deeper than the shallowest one told in the round before. The rest is held back
 * for the next frame, which reads the boxes again.
 *
 * JavaScript cannot see where a frame begins. An event of the host starts afresh, unless something is held back: a
 * tick of a transition may come before or after the frame callbacks. After a commit of JavaScript the depth counts
 * until the next frame, as a handler can commit later, for example after an `await`.
 *
 * After a round that told somebody, the boxes are read again if JavaScript committed (each commit calls `committed`), or
 * if the core counted a change. A handler can make the host commit, and JavaScript hears of that only when the call has
 * ended. Without the reading nothing would be held back then, so that event would start afresh, and the loop would have
 * no end. A handler that commits later, for example after an `await`, starts a new flush, so its boxes are read then.
 */
export function createLayoutRounds({ bn, layoutListeners, elementFn, isDisposed }) {
  let deeperThan = -1;
  let held = false;
  let frameAsked = false;
  let reported = false;
  let telling = false;
  let handlerTurn = 0;
  let commits = 0;

  function askFrame(root) {
    if (frameAsked) return;
    frameAsked = true;
    nextFrame(() => {
      const rest = held;
      deeperThan = -1;
      held = frameAsked = reported = false;
      if (rest && !isDisposed()) tellRounds(root, true);
    });
  }

  async function watchHandlers() {
    const turn = ++handlerTurn;
    for (let i = 0; i < HANDLER_MICROTASKS; i++) await Promise.resolve();
    if (turn === handlerTurn) handlerTurn = 0;
  }

  /** `ofCommit`: after a commit of JavaScript, not for an event of the host. */
  function tellRounds(root, ofCommit = false) {
    // A handler made the host report. The next round of the loop below reads its boxes.
    if (telling || layoutListeners.size === 0 || !root) return;
    if (!ofCommit && !held) deeperThan = -1;
    const skip = new Set();
    let byHandler = ofCommit && handlerTurn !== 0;
    let waiting = null;
    let told = false;
    telling = true;
    try {
      for (;;) {
        const before = commits;
        const round = flushNodeLayoutListeners({
          bn,
          layoutListeners,
          root,
          boundElementFn: elementFn(),
          isDisposed,
          deeperThan,
          skip,
        });
        if (isDisposed()) return;
        for (const rec of round.failed) skip.add(rec);
        held = round.held.length > 0;
        // What waited before the first handler ran is not a handler's change.
        waiting ??= new Set(round.held);
        byHandler ||= round.held.some((rec) => !waiting.has(rec));
        if (round.shallowest === Infinity) break;
        told = true;
        deeperThan = round.shallowest;
        // Asked after the last listener, also after one that threw.
        if (commits === before && round.changes !== undefined && layoutChanges(bn) === round.changes) break;
      }
    } finally {
      telling = false;
    }
    if (held && byHandler && !reported) {
      reported = true;
      console.error(LAYOUT_LOOP);
    }
    if (held || (told && ofCommit)) askFrame(root);
    // Without a frame nothing would end the depth.
    if (!frameAsked) deeperThan = -1;
    if (told) watchHandlers();
  }

  return {
    tell: tellRounds,
    committed() {
      commits += 1;
    },
  };
}
