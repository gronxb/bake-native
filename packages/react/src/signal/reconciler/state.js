// Per-renderer instance metadata, handle-to-key tracking, and DOM/layout registries.

export function createInitialMeta() {
  return {
    kind: -1,
    tagName: '',
    customType: 0,
    styleMap: null,
    extraStyle: '',
    className: '',
    text: undefined,
    bakedText: '',
    value: '',
    checked: false,
    scrollTop: 0,
    scrollLeft: 0,
    imageSrc: null,
    floats: null,
    customPayload: null,
    attrs: new Map(),
    handlerMask: 0,
    key: undefined,
    firstChild: null,
    nextSibling: null,
    modalOpen: false,
    popoverOpen: false,
    onLayout: null,
    lastLayout: null,
    onParentLayout: null,
    lastParentLayout: null,
  };
}

export function createRendererState() {
  const handlersByKey = new Map();
  const handleByKey = new Map();
  const hydratedKeys = new Set();
  const layoutEntries = new Set();
  const capturedPointers = new Map();
  const metaByHandle = new WeakMap();
  const parentOf = new WeakMap();
  const domElementByHandle = new WeakMap();

  function getMeta(handle) {
    let m = metaByHandle.get(handle);
    if (!m) {
      m = createInitialMeta();
      metaByHandle.set(handle, m);
    }
    return m;
  }

  function ensureKey(bn, handle, meta) {
    if (meta.key === undefined && typeof bn.key === 'function') {
      meta.key = bn.key(handle);
    }
    if (meta.key !== undefined) {
      handleByKey.set(meta.key, handle);
    }
    return meta.key;
  }

  return {
    handlersByKey,
    handleByKey,
    hydratedKeys,
    layoutEntries,
    capturedPointers,
    metaByHandle,
    parentOf,
    domElementByHandle,
    hydrationDiagnostics: null,
    hydrationUnclaimed: 0,
    getMeta,
    ensureKey,
  };
}
