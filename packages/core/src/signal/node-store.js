import { SPECIAL_PROP_KINDS } from './properties.js';
import { TAG_ID } from './style-keys.js';

// Renderer IDs outlive native handles. A text run may lose its handle while the renderer
// keeps its node, and a recreated node keeps its listeners but gets a new native key.
export function createNodeStore(bn, rootHandle, updateHandlerMask) {
  const nodes = new Map();
  const byKey = new Map();
  const pendingRefListeners = new Map();

  function create(id, type, props, kind, customTypeId, prev) {
    const isDialog = kind === TAG_ID.Modal && props.role === 'dialog' && props.visible == null;
    const rec = {
      id,
      type,
      kind,
      customTypeId,
      handle: null,
      key: 0,
      parent: null,
      children: [],
      props,
      styleMap: null,
      styleMapShared: false,
      attrs: null,
      lastClass: '',
      lastImageSrc: null,
      lastChartPts: null,
      lastCustomPayload: undefined,
      lastSwiftUiPayload: undefined,
      lastExtraStyle: '',
      lastInlineText: undefined,
      lastInputPayload: '',
      lastValue: undefined,
      controlValue: undefined,
      lastLayout: null,
      lastParentLayout: null,
      scrollLeft: 0,
      scrollTop: 0,
      modalOpen: false,
      dialogModalOpen: false,
      isDialog,
      dialogSheetOpen: isDialog && props.open != null && props.open !== false,
      dialogReturnValue: '',
      popoverOpen: false,
      prevFocusId: null,
      hiddenState: false,
      wasCollapsedText: false,
      renderedText: undefined,
      buttonLabelHandle: null,
      toggleLabelHandle: null,
      toggleSwitchHandle: null,
      toggleSwitchKey: 0,
      swiftDisabled: false,
      listeners: prev?.listeners ?? null,
      refListeners: prev?.refListeners ?? null,
      refListenerKeys: prev?.refListenerKeys ?? null,
      handlerMask: 0,
      isSpecialType: SPECIAL_PROP_KINDS.has(kind) || type.startsWith('swiftui-'),
      lastStyleBase: null,
      lastOverlayKey: '',
      lastOverlayVal: undefined,
      subtreeRoot: null,
      textValue: type === '#text' ? String(props.value ?? '') : '',
      destroyed: false,
      _claimedInPlace: false,
    };
    nodes.set(id, rec);
    const pending = pendingRefListeners.get(id);
    if (pending) {
      pendingRefListeners.delete(id);
      for (const [key, set] of pending) {
        for (const fn of set) addRef(rec, key, fn);
      }
    }
    if (pending || prev) updateHandlerMask(rec);
    return rec;
  }

  function bindHandle(rec, handle) {
    rec.handle = handle;
    rec.key = bn.key(handle);
    byKey.set(rec.key, rec);
  }

  function bindToggle(rec, handle) {
    rec.toggleSwitchHandle = handle;
    rec.toggleSwitchKey = bn.key(handle);
    byKey.set(rec.toggleSwitchKey, rec);
  }

  function clearHandle(rec) {
    byKey.delete(rec.key);
    rec.handle = null;
    rec.key = 0;
    if (rec.toggleSwitchHandle) {
      byKey.delete(rec.toggleSwitchKey);
      rec.toggleSwitchHandle = null;
      rec.toggleSwitchKey = 0;
    }
  }

  function destroy(rec) {
    rec.destroyed = true;
    if (rec.handle) byKey.delete(rec.key);
    if (rec.toggleSwitchHandle) byKey.delete(rec.toggleSwitchKey);
    if (pendingRefListeners.size) pendingRefListeners.delete(rec.id);
    nodes.delete(rec.id);
  }

  function addRef(rec, key, fn) {
    if (fn == null) {
      (rec.refListenerKeys ??= new Set()).add(key);
    } else {
      const refs = (rec.refListeners ??= new Map());
      let set = refs.get(key);
      if (!set) refs.set(key, (set = new Set()));
      set.add(fn);
    }
  }

  function registerRefListener(id, key, fn) {
    const rec = nodes.get(id);
    if (!rec) {
      let refs = pendingRefListeners.get(id);
      if (!refs) pendingRefListeners.set(id, (refs = new Map()));
      let set = refs.get(key);
      if (!set) refs.set(key, (set = new Set()));
      set.add(fn);
      return;
    }
    addRef(rec, key, fn);
    updateHandlerMask(rec);
  }

  function unregisterRefListener(id, key, fn = null) {
    const rec = nodes.get(id);
    const refs = rec ? rec.refListeners : pendingRefListeners.get(id);
    if (rec && fn == null) {
      rec.refListenerKeys?.delete(key);
    } else {
      const set = refs?.get(key);
      if (set) {
        set.delete(fn);
        if (!set.size) refs.delete(key);
        if (!rec && !refs.size) pendingRefListeners.delete(id);
      }
    }
    if (rec) updateHandlerMask(rec);
  }

  const rootRec = create(0, 'Root', {}, TAG_ID.Root, 0);
  bindHandle(rootRec, rootHandle);

  return {
    nodes,
    byKey,
    rootRec,
    create,
    destroy,
    bindHandle,
    bindToggle,
    clearHandle,
    registerRefListener,
    unregisterRefListener,
  };
}
