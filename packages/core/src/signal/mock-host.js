// Recording JS implementation of the `__bn.*` direct primitive surface.
// Used for build-time `.baked` generation (same reconciler/adapter!) and fast Node tests.

import { INSERT_REFUSED } from './host-tree.js';
import { inlineStyleError } from './inline-style-check.js';
import { CUSTOM_TYPE, STYLE_KEY_NAMES, TAG_ID, TAG_NAMES, UNIT_UNSET } from './style-keys.js';

export function createMockHost(options = {}) {
  let nextKey = 1;
  let nextCustomType = 100;
  const customTypes = new Map([
    ['Chart', CUSTOM_TYPE.Chart],
    ['Video', CUSTOM_TYPE.Video],
    ['Svg', CUSTOM_TYPE.Svg],
    ['Control', CUSTOM_TYPE.Control],
    ['SwiftUi', CUSTOM_TYPE.SwiftUi],
    ['Canvas', CUSTOM_TYPE.Canvas],
  ]);

  const stats = {
    nodesCreated: 0,
    commits: 0,
    styleCalls: 0,
    textCalls: 0,
    transformCalls: 0,
    opacityCalls: 0,
    clearCalls: 0,
    showModalCalls: 0,
    hideOverlayCalls: 0,
    stylesheets: [],
    // The render asked matchMedia for the color scheme (`mediaMatches`).
    readsColorScheme: false,
  };
  // key -> index in stats.stylesheets, for the sheets registered with a key.
  const sheetKeys = new Map();

  function makeNode(kind, customTypeId = 0) {
    return {
      _key: nextKey++,
      kind,
      customTypeId,
      parent: null,
      children: [],
      styles: new Map(),
      attrs: new Map(),
      className: '',
      text: '',
      imageSrc: '',
      floats: null,
      customPayload: '',
      handlers: 0,
      transform: null,
      directOpacity: null,
      focused: false,
      modalOpen: false,
      scrollX: 0,
      scrollY: 0,
      removed: false,
    };
  }

  // As the core's `detach_subtree`: every node of a removed subtree is unlinked and removed for good.
  function detachSubtree(node) {
    for (const child of node.children.splice(0)) detachSubtree(child);
    node.parent = null;
    node.removed = true;
  }

  const rootNode = makeNode(TAG_ID.Root);
  let hydrationTree = options.initialTree || null;
  let hydrationTaken = false;
  const evaluatedChunks = new Set();

  const bn = {
    _root: rootNode,
    _stats: stats,
    platform: options.platform,
    // Web prefetch mounts browser primitives in the recording host, without a DOM.
    webProbeTags:
      options.platform === 'web'
        ? new Map([
            ['div', 'View'],
            ['span', 'Text'],
            ['img', 'Image'],
            ['button', 'View'],
            ['input', 'TextInput'],
            ['textarea', 'TextInput'],
          ])
        : undefined,

    evalChunk(chunkId) {
      if (
        typeof chunkId !== 'string' ||
        !chunkId ||
        chunkId.startsWith('/') ||
        chunkId.includes('..') ||
        chunkId.includes('\\')
      ) {
        throw new Error(`__bn.evalChunk: invalid chunkId '${chunkId}'`);
      }
      if (evaluatedChunks.has(chunkId)) return true;
      if (typeof options.evalChunk !== 'function') {
        throw new Error(`__bn.evalChunk: host does not support lazy chunk loading`);
      }
      evaluatedChunks.add(chunkId);
      try {
        options.evalChunk(chunkId);
      } catch (err) {
        evaluatedChunks.delete(chunkId);
        throw err;
      }
      return true;
    },

    setHydrationTree(rootWithChildren) {
      hydrationTree = rootWithChildren;
      hydrationTaken = false;
    },

    root() {
      return rootNode;
    },

    create(kind) {
      stats.nodesCreated++;
      return makeNode(kind, 0);
    },

    createCustom(typeId) {
      stats.nodesCreated++;
      return makeNode(TAG_ID.Custom, typeId);
    },

    registerCustomView(name) {
      if (customTypes.has(name)) return customTypes.get(name);
      const id = nextCustomType++;
      customTypes.set(name, id);
      return id;
    },

    hasBakedTree() {
      return !hydrationTaken && Boolean(hydrationTree && hydrationTree.children && hydrationTree.children.length > 0);
    },

    bakedNodeIndex(key) {
      if (hydrationTaken || !hydrationTree) return -1;
      const list = [];
      (function walk(n) {
        for (const c of n.children || []) {
          list.push(c);
          walk(c);
        }
      })(hydrationTree);
      return list.findIndex((n) => n._key === key);
    },

    bakedNode(index) {
      if (hydrationTaken || !hydrationTree || index < 0) return null;
      const list = [];
      (function walk(n) {
        for (const c of n.children || []) {
          list.push(c);
          walk(c);
        }
      })(hydrationTree);
      return list[index] || null;
    },

    takeHydrationTree() {
      if (hydrationTaken) return null;
      hydrationTaken = true;
      if (!hydrationTree || !hydrationTree.children || hydrationTree.children.length === 0) {
        return null;
      }
      function wrap(node) {
        const entry = {
          h: node,
          kind: node.kind,
          customType: node.customTypeId || 0,
          children: node.children.map(wrap),
        };
        if (node.text) entry.text = node.text;
        return entry;
      }
      return {
        root: hydrationTree,
        children: hydrationTree.children.map(wrap),
      };
    },

    style(h, key, value, unit) {
      if (!h || h.removed) return;
      stats.styleCalls++;
      if (unit === UNIT_UNSET) {
        h.styles.delete(key);
      } else {
        h.styles.set(key, { value, unit });
      }
    },

    transform(h, a, b, c, d, tx, ty) {
      if (!h || h.removed) return;
      stats.transformCalls++;
      h.transform = [a, b, c, d, tx, ty];
    },

    opacity(h, value) {
      if (!h || h.removed) return;
      stats.opacityCalls++;
      h.directOpacity = value;
    },

    text(h, str) {
      if (!h || h.removed) return;
      stats.textCalls++;
      h.text = String(str ?? '');
    },

    image(h, src) {
      if (!h || h.removed) return;
      h.imageSrc = String(src ?? '');
    },

    chart(h, pts) {
      if (!h || h.removed) return;
      h.floats = pts instanceof Float32Array ? pts : new Float32Array(pts || []);
    },

    customFloats(h, pts) {
      bn.chart(h, pts);
    },

    customPayload(h, str) {
      if (!h || h.removed) return;
      h.customPayload = String(str ?? '');
    },

    className(h, str) {
      if (!h || h.removed) return;
      h.className = String(str ?? '');
    },

    attr(h, name, value) {
      if (!h || h.removed) return;
      if (value === null || value === undefined) {
        h.attrs.delete(name);
      } else {
        h.attrs.set(name, String(value));
      }
    },

    // A keyed sheet replaces the one registered under the same key (empty CSS drops it).
    stylesheet(css, key) {
      const text = String(css ?? '');
      const at = key === undefined ? undefined : sheetKeys.get(key);
      if (at !== undefined) stats.stylesheets[at] = text;
      else if (text) {
        if (key !== undefined) sheetKeys.set(key, stats.stylesheets.length);
        stats.stylesheets.push(text);
      }
      return true;
    },

    handlers(h, mask) {
      if (!h || h.removed) return;
      h.handlers = mask >>> 0;
    },

    insert(parent, child, before) {
      if (!parent || !child) return;
      if (parent.removed) return INSERT_REFUSED.parent;
      if (child.removed || child === rootNode) return INSERT_REFUSED.child;
      if (before && (before === child || before.parent !== parent)) return INSERT_REFUSED.before;
      for (let n = parent; n; n = n.parent) if (n === child) return INSERT_REFUSED.cycle;
      if (child.parent) {
        const oldIdx = child.parent.children.indexOf(child);
        if (oldIdx >= 0) child.parent.children.splice(oldIdx, 1);
      }
      child.parent = parent;
      if (before) parent.children.splice(parent.children.indexOf(before), 0, child);
      else parent.children.push(child);
    },

    remove(parent, child) {
      if (!parent || !child || child.parent !== parent) return;
      parent.children.splice(parent.children.indexOf(child), 1);
      detachSubtree(child);
    },

    clear(parent) {
      if (!parent) return;
      stats.clearCalls++;
      for (const c of parent.children.splice(0)) detachSubtree(c);
    },

    commit() {
      stats.commits++;
      return { nodesVisited: 0, hostCalls: 0, layoutMs: 0 };
    },

    key(h) {
      return h ? h._key : 0;
    },

    rect() {
      return { x: 0, y: 0, width: 0, height: 0 };
    },

    measureInWindow(h) {
      if (!h || h.removed) return { x: 0, y: 0, width: 0, height: 0 };
      const r = bn.rect(h) || { x: 0, y: 0, width: 0, height: 0 };
      const origin = typeof bn.rootWindowOrigin === 'function' ? bn.rootWindowOrigin() : null;
      return {
        x: (Number(r.x) || 0) + (origin ? Number(origin.x) || 0 : 0),
        y: (Number(r.y) || 0) + (origin ? Number(origin.y) || 0 : 0),
        width: Number(r.width) || 0,
        height: Number(r.height) || 0,
      };
    },

    offsetMetrics(h) {
      const r = bn.rect(h) || { x: 0, y: 0, width: 0, height: 0 };
      return {
        left: r.x,
        top: r.y,
        width: r.width,
        height: r.height,
        clientLeft: 0,
        clientTop: 0,
        clientWidth: r.width,
        clientHeight: r.height,
        parentKey: 0,
      };
    },

    focus(h) {
      if (h) h.focused = true;
    },

    focusReport(h, focused) {
      if (h) h.focused = focused;
    },

    blur(h) {
      if (h) h.focused = false;
    },

    scrollTo(h, x, y) {
      if (h) {
        h.scrollX = x;
        h.scrollY = y;
      }
    },

    showModal(h) {
      stats.showModalCalls++;
      if (h) h.modalOpen = true;
    },

    hideOverlay(h) {
      stats.hideOverlayCalls++;
      if (h) {
        h.modalOpen = false;
      }
    },

    styleKeyCount() {
      return STYLE_KEY_NAMES.length;
    },

    styleKeyName(k) {
      return STYLE_KEY_NAMES[k] ?? null;
    },

    tagCount() {
      return TAG_NAMES.length;
    },

    tagName(t) {
      return TAG_NAMES[t] ?? null;
    },
  };

  // matchMedia (media-query.js) while the build renders. The only answer a first screen may use is the color
  // scheme: light, and the baked file says so (BAKED_FLAG_LIGHT_ONLY). `mediaRead` hears of every other one.
  bn.mediaText = (query) => query.trim().toLowerCase();
  bn.mediaMatches = (media) => {
    const scheme = /^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/.exec(media)?.[1];
    if (scheme) stats.readsColorScheme = true;
    else options.mediaRead?.(media);
    return scheme === 'light';
  };
  bn.watchMedia = () => {};
  if (typeof options.lintInlineStyle === 'function') {
    bn.lintInlineStyle = options.lintInlineStyle;
  }
  // The check that a release bundle leaves out, for the build's render of its first screen.
  bn.inlineStyleError = (key, value) => inlineStyleError(bn, key, value);

  return bn;
}
