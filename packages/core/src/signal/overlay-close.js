import { observeBack, requestBack } from '../back-handler.js';

// Reuse the session's existing close entries. A subscription advertises predictive
// Back even with no visible layer. A declined request must keep that subscription.
export function bindOverlayClose(events) {
  const { closeStack, removeCloseEntry, dispatchFromNative } = events.api;
  const fallback = { kind: 'watcher', onRequestClose: requestBack };
  let listening = false;
  function enable() {
    if (listening && !closeStack.includes(fallback)) {
      closeStack.unshift(fallback);
      events.syncCloseTargets();
    }
  }
  const dispose = observeBack((enabled) => {
    listening = enabled;
    if (enabled) enable();
    else removeCloseEntry(fallback);
  });
  let show = 0;
  function modal(rec, open, props = rec.props) {
    const index = closeStack.findIndex((e) => e.kind === 'overlay' && e.id === rec.id);
    if (!open) rec.overlayShow = undefined;
    else rec.overlayShow ??= ++show;
    if (!open || (props['data-bake-pass'] && !props['data-bake-listen'])) {
      if (index >= 0) removeCloseEntry(closeStack[index]);
      return;
    }
    const level = Number(props['data-bake-level'] ?? 0);
    if (index >= 0 && closeStack[index].level === level) return;
    const entry = index < 0 ? { kind: 'overlay', id: rec.id, show: rec.overlayShow } : closeStack.splice(index, 1)[0];
    entry.level = level;
    const before = closeStack.findIndex(
      (e) => e.kind === 'overlay' && (e.level > entry.level || (e.level === entry.level && e.show > entry.show)),
    );
    closeStack.splice(before < 0 ? closeStack.length : before, 0, entry);
    events.syncCloseTargets();
  }
  function dispatch(root, element, close, key, type, payload, extra, media) {
    try {
      return dispatchFromNative(root, element, close, key, type, payload, extra, media);
    } finally {
      if (listening && (type === 'closerequest' || (type === 'dismiss' && key === 0))) enable();
    }
  }
  return { modal, dispose, dispatch };
}
