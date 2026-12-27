// BakeNative direct `__bn.*` signal-to-node adapter for `@bake-native/octane`.
// Fine-grained Octane signals write directly into Rust `Node` handles (`__bn.style`,
// `__bn.text`, `__bn.transform`, `__bn.opacity`, `__bn.className`) with zero BakeBuffer
// and zero shadow-tree diffing, while supporting `viewsCreatedOnAdopt = 0` hydration.

import {
  createAdoptionSession,
  createLater,
  createListSlotPool,
  HANDLER_INPUT,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  TAG_ID,
  UNIT_UNSET,
  encodeExtraInlineCss,
  encodePropsStyles,
  resolveSignalTag,
  validateListProp,
} from '@bake-native/core/host';
export { octaneRenderer } from '../octane-renderer.js';

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

export function createOctaneSignalAdapter(bnOverride) {
  const getBn = () => {
    const bn = bnOverride || globalThis.__bn;
    if (!bn) throw new Error('BakeNative Octane adapter: globalThis.__bn is not installed');
    return bn;
  };

  // A host can bind a row in the middle of a commit, where the page takes no change.
  const later = createLater();
  const commitNow = () => {
    later.enter();
    try {
      getBn().commit();
    } finally {
      later.leave();
    }
  };
  // The handler of a press can run inside a commit. What it changes is committed after that one.
  const commit = () => later.idle(commitNow);

  const handlersByKey = new Map();
  let adoption = null;
  let parent = null;

  const stylePropsBox = { style: null };
  const styleMeta = { mayHaveExtra: false };

  function applyStyleDiff(handle, state, styleProp) {
    const bn = getBn();
    stylePropsBox.style = styleProp;
    styleMeta.mayHaveExtra = false;
    const nextMap = encodePropsStyles(stylePropsBox, styleMeta);
    stylePropsBox.style = null;
    const prevMap = state.map;
    for (const [keyId, entry] of nextMap.entries()) {
      const prev = prevMap ? prevMap.get(keyId) : undefined;
      if (!prev || prev.value !== entry.value || prev.unit !== entry.unit) {
        bn.style(handle, keyId, entry.value, entry.unit);
      }
    }
    if (prevMap) {
      for (const keyId of prevMap.keys()) {
        if (!nextMap.has(keyId)) bn.style(handle, keyId, 0, UNIT_UNSET);
      }
    }
    state.map = nextMap;
    if (styleMeta.mayHaveExtra || state.extra !== '') {
      const extraCss = styleMeta.mayHaveExtra ? encodeExtraInlineCss(styleProp) : '';
      if (extraCss !== state.extra && typeof bn.attr === 'function') {
        if (IS_DEV && extraCss && typeof bn.lintInlineStyle === 'function') {
          const lintErr = bn.lintInlineStyle(extraCss);
          if (lintErr) {
            throw new Error(`Invalid inline style \`${extraCss}\` on native targets: ${lintErr}`);
          }
        }
        bn.attr(handle, 'style', extraCss || null);
        state.extra = extraCss;
      }
    }
  }

  /**
   * Create a lightweight reactive signal (compatible with Octane fine-grained signals).
   * Subscribers run synchronously and commit only the mutated node handle.
   */
  function createSignal(initial) {
    let value = initial;
    const subs = new Set();
    const read = () => value;
    read.set = (next) => {
      const v = typeof next === 'function' ? next(value) : next;
      if (Object.is(v, value)) return;
      value = v;
      for (const fn of subs) fn(value);
      commit();
    };
    read.subscribe = (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    };
    return read;
  }

  function element(tagName, props = {}, buildChildren) {
    const bn = getBn();
    const { tag, customTypeId } = resolveSignalTag(tagName, props);
    // Factories claim in forward order. Insertion anchors are assigned after children return.
    const claimed = adoption?.tryClaim(parent, tag, customTypeId, null);
    const handle = claimed ?? (tag === TAG_ID.Custom ? bn.createCustom(customTypeId) : bn.create(tag));

    if (props.style !== undefined) {
      const styleState = { map: null, extra: '' };
      if (typeof props.style === 'function' && typeof props.style.subscribe === 'function') {
        applyStyleDiff(handle, styleState, props.style());
        props.style.subscribe((val) => {
          applyStyleDiff(handle, styleState, val);
        });
      } else {
        applyStyleDiff(handle, styleState, props.style);
      }
    }

    if (props.className !== undefined || props.class !== undefined) {
      const cls = props.className ?? props.class;
      if (typeof cls === 'function' && typeof cls.subscribe === 'function') {
        bn.className(handle, String(cls() ?? ''));
        cls.subscribe((v) => bn.className(handle, String(v ?? '')));
      } else {
        bn.className(handle, String(cls ?? ''));
      }
    }

    if (props.text !== undefined) {
      if (typeof props.text === 'function' && typeof props.text.subscribe === 'function') {
        const initialText = String(props.text() ?? '');
        adoption?.recordText?.(handle, initialText);
        bn.text(handle, initialText);
        props.text.subscribe((v) => bn.text(handle, String(v ?? '')));
      } else {
        const initialText = String(props.text ?? '');
        adoption?.recordText?.(handle, initialText);
        bn.text(handle, initialText);
      }
    }

    if (props.transform !== undefined && typeof props.transform.subscribe === 'function') {
      const applyT = (t) => bn.transform(handle, t.a ?? 1, t.b ?? 0, t.c ?? 0, t.d ?? 1, t.tx ?? 0, t.ty ?? 0);
      applyT(props.transform());
      props.transform.subscribe(applyT);
    }

    if (props.opacity !== undefined && typeof props.opacity.subscribe === 'function') {
      bn.opacity(handle, Number(props.opacity()));
      props.opacity.subscribe((v) => bn.opacity(handle, Number(v)));
    }

    if (typeof bn.attr === 'function') {
      const isSvg = tag === TAG_ID.Svg;
      const writeAttr = (name, raw, isDataOrAria) => {
        if (raw === undefined || raw === null || (!isDataOrAria && raw === false)) bn.attr(handle, name, null);
        else bn.attr(handle, name, raw === true ? 'true' : raw === false ? 'false' : String(raw));
      };
      for (const k in props) {
        if (
          k === 'style' ||
          k === 'className' ||
          k === 'class' ||
          k === 'text' ||
          k === 'transform' ||
          k === 'opacity' ||
          k === 'children' ||
          k === 'ref' ||
          k === 'key' ||
          /^on[A-Z]/.test(k)
        )
          continue;
        const c0 = k.charCodeAt(0);
        const isDataOrAria = (c0 === 100 && k.startsWith('data-')) || (c0 === 97 && k.startsWith('aria-'));
        const isSvgStructural =
          isSvg && (k === 'viewBox' || k === 'preserveAspectRatio' || k === 'width' || k === 'height');
        if (
          !isSvgStructural &&
          k !== 'id' &&
          k !== 'role' &&
          k !== 'dir' &&
          k !== 'tabIndex' &&
          k !== 'tabindex' &&
          !isDataOrAria
        )
          continue;
        const v = props[k];
        if (typeof v === 'function' && typeof v.subscribe === 'function') {
          writeAttr(k, v(), isDataOrAria);
          v.subscribe((next) => writeAttr(k, next, isDataOrAria));
        } else if (
          v !== undefined &&
          v !== null &&
          (isDataOrAria || v !== false) &&
          typeof v !== 'function' &&
          typeof v !== 'object'
        ) {
          writeAttr(k, v, isDataOrAria);
        }
      }
    }

    let mask = 0;
    if (typeof props.onPress === 'function' || typeof props.onClick === 'function') mask |= HANDLER_PRESS;
    if (
      typeof props.onScroll === 'function' ||
      typeof props.onBind === 'function' ||
      typeof props.onUnbind === 'function'
    ) {
      mask |= HANDLER_SCROLL;
    }
    if (typeof props.onInput === 'function') mask |= HANDLER_INPUT;
    if (mask !== 0) {
      bn.handlers(handle, mask);
      const key = bn.key(handle);
      handlersByKey.set(key, {
        onPress: props.onPress || props.onClick || null,
        onScroll: props.onScroll || null,
        onBind: props.onBind || null,
        onUnbind: props.onUnbind || null,
        onInput: props.onInput || null,
      });
    }

    if (typeof buildChildren === 'function') {
      const previous = parent;
      parent = handle;
      const kids = buildChildren() || [];
      parent = previous;
      // Child factories have already claimed their handles. Work backwards
      // so a new child can be inserted before the next retained sibling.
      let before = null;
      for (let i = kids.length - 1; i >= 0; i--) {
        const child = kids[i];
        if (!child) continue;
        if (!child.adopted) bn.insert(handle, child.handle, before);
        before = child.handle;
      }
    }

    return { handle, adopted: Boolean(claimed) };
  }

  function list({ data = [], itemHeight = 64, poolSize = 20, renderSlot, style }) {
    validateListProp('poolSize', poolSize, { allowOctaneExtras: true });
    const count = data.length;
    const pool = createListSlotPool(poolSize, true);
    const makeSlot = (slot) => {
      const row = createSignal(slot.index);
      slot.subscribe(row.set);
      return element('View', { style: { position: 'absolute', left: 0, right: 0, top: 0, height: itemHeight } }, () => [
        renderSlot(row, data, slot.id),
      ]);
    };
    let made = 0;
    const newSlots = () => {
      const added = pool.update(data).slots.slice(made);
      made += added.length;
      return added.map(makeSlot);
    };

    const node = element(
      'List',
      {
        style: [{ flex: 1 }, style, { listItemCount: count, listItemHeight: itemHeight }],
        onBind(slot, row) {
          if (!pool.bind(slot, row)) return;
          const bn = getBn();
          for (const slotNode of newSlots()) bn.insert(node.handle, slotNode.handle, null);
          commit();
        },
        onUnbind() {},
      },
      newSlots,
    );
    return node;
  }

  function hydrateRoot(buildTree) {
    const bn = getBn();
    const tree = bn.takeHydrationTree();
    const hydrated = Boolean(tree);
    const rootHandle = tree ? tree.root : bn.root();
    parent = rootHandle;
    adoption = tree && createAdoptionSession(bn, rootHandle, tree.children);
    // Until the tree is in the page an event waits, as in a commit.
    later.enter();
    try {
      const top = buildTree();
      if (top && !top.adopted) bn.insert(rootHandle, top.handle, null);
      adoption?.finish();
      parent = null;
      adoption = null;
      // The first commit already binds the rows of a list.
      globalThis.__bnDispatch = (key, type, payload, extra) => dispatch(key, type, payload, extra);
      commitNow();
    } finally {
      parent = null;
      adoption = null;
      later.leave();
    }
    return { hydrated, root: rootHandle };
  }

  function dispatch(key, type, payload, extra) {
    const entry = handlersByKey.get(key);
    if (!entry) return false;
    // The host waits for the answer to a press. Everything else keeps the order of the host.
    if (type === 'press' || !later.waits) return deliver(entry, type, payload, extra);
    later.push(() => {
      if (handlersByKey.get(key) === entry) deliver(entry, type, payload, extra);
    });
    if (!later.busy) later.run();
    return true;
  }

  function deliver(entry, type, payload, extra) {
    if (type === 'press' && entry.onPress) {
      entry.onPress(payload);
      return true;
    }
    if (type === 'scroll' && entry.onScroll) {
      entry.onScroll(payload);
      return true;
    }
    if (type === 'bind' && entry.onBind) {
      const slotIdx = Math.floor(payload / 16777216);
      const rowPos = payload - slotIdx * 16777216;
      entry.onBind(slotIdx, rowPos);
      return true;
    }
    if (type === 'unbind' && entry.onUnbind) {
      entry.onUnbind(payload);
      return true;
    }
    if (type === 'input' && entry.onInput) {
      entry.onInput(extra ?? payload);
      return true;
    }
    return false;
  }

  return {
    createSignal,
    element,
    list,
    hydrateRoot,
    dispatch,
    TAG_ID,
  };
}
