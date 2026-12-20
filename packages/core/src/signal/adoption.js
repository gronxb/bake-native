// Each parent's native children are a materialized live prefix followed by an
// unclaimed baked suffix. Insert new nodes at that boundary so later siblings
// can still claim the head of the suffix without moving it.
export function createAdoptionSession(bn, rootHandle, children) {
  const cursors = new Map([[rootHandle, { list: children, idx: 0 }]]);
  let adoptedCount = 0;

  function nextUnclaimedHandle(parentHandle) {
    const cur = cursors.get(parentHandle);
    return cur?.list[cur.idx]?.h;
  }

  function tryClaim(parentHandle, kind, customTypeId, beforeHandle) {
    // An explicit insertion precedes an already materialized sibling.
    if (beforeHandle) return;
    const cur = cursors.get(parentHandle);
    const candidate = cur?.list[cur.idx];
    if (candidate?.kind !== kind) return;
    if (candidate.customType !== customTypeId) return;
    cur.idx++;
    cursors.set(candidate.h, { list: candidate.children, idx: 0 });
    adoptedCount++;
    return candidate.h;
  }

  function finish() {
    // Removing a stale parent detaches its whole subtree. Only the children
    // of the root and claimed parents need to be inspected.
    for (const [parent, { list, idx }] of cursors) {
      for (let i = idx; i < list.length; i++) bn.remove(parent, list[i].h);
    }
    return adoptedCount;
  }

  return { tryClaim, nextUnclaimedHandle, finish };
}
