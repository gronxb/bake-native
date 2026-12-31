import { TAG_ID, isSwiftTag } from './tags.js';
import { resetHandleProps } from './properties.js';
import { flushDirtySvgs, SVG_CHILD_TAGS } from './svg.js';
import { svgLeftOut } from './svg-left-out.js';
import { flushDirtySwiftUis } from './swift-ui.js';

// Serialized descendants have no native handles. Nested hosts belong to the outermost
// payload, so editing or moving any descendant invalidates that native root.
// `swiftui-bakeview` is a portal boundary inside a native SwiftUI host: it serializes as a
// leaf placeholder in the SwiftUI JSON payload while its own native handle and primitive
// descendants mount directly on the host so Rust Taffy lays them out and UIKit draws them.
export function createSubtrees(bn, clearHandle, onPortalAttach, onPortalDetach) {
  const platform = bn.platform ?? (typeof __bnPlatform !== 'undefined' ? __bnPlatform : undefined);
  const useNativeSwiftUi =
    platform === 'ios' && typeof bn.createCustom === 'function' && typeof bn.customPayload === 'function';
  const dirtySvgs = new Set();
  const dirtySwiftUis = new Set();

  function isRoot(rec) {
    return rec.kind === TAG_ID.Svg || (useNativeSwiftUi && rec.type === 'swiftui-host');
  }

  function isPortal(rec) {
    return useNativeSwiftUi && rec.type === 'swiftui-bakeview';
  }

  function invalidate(rec) {
    const root = rec.subtreeRoot || (isRoot(rec) ? rec : null);
    if (root) (root.kind === TAG_ID.Svg ? dirtySvgs : dirtySwiftUis).add(root);
    return root;
  }

  function detachPortal(rec) {
    const prevHost = rec.portalHost;
    if (!prevHost) return;
    const list = prevHost.portals;
    if (list) {
      const idx = list.indexOf(rec);
      if (idx >= 0) list.splice(idx, 1);
    }
    rec.portalHost = null;
    onPortalDetach?.(prevHost, rec);
  }

  function setOwner(rec, root) {
    if (root && SVG_CHILD_TAGS.has(rec.type) && root.kind !== TAG_ID.Svg) {
      throw new Error('BakeNative fail-closed: ' + rec.type + ' requires an Svg ancestor');
    }
    if (isPortal(rec)) {
      const nextHost = root && root.type === 'swiftui-host' ? root : null;
      if ((rec.portalHost || null) === nextHost) return;
      detachPortal(rec);
      if (nextHost) {
        rec.portalHost = nextHost;
        (nextHost.portals ??= []).push(rec);
        onPortalAttach?.(nextHost, rec);
      }
      return;
    }
    if (rec.subtreeRoot === root) return;
    rec.subtreeRoot = root;
    // Update children (including portals owned by a nested host) before clearing this node's
    // native handle so `detachPortal` can still remove portals from the old native host.
    const owner = root || (isRoot(rec) ? rec : null);
    for (let i = 0; i < rec.children.length; i++) setOwner(rec.children[i], owner);
    if (rec.handle) {
      clearHandle(rec);
      resetHandleProps(rec);
    }
  }

  return {
    useNativeSwiftUi,
    isRoot,
    isPortal,
    invalidate,
    isChildType(type) {
      return (
        SVG_CHILD_TAGS.has(type) ||
        svgLeftOut(type) ||
        (useNativeSwiftUi && isSwiftTag(type) && type !== 'swiftui-host' && type !== 'swiftui-bakeview')
      );
    },
    attach(parent, child) {
      if (isPortal(parent)) return null;
      const root = invalidate(parent);
      if (root || child.subtreeRoot || child.portalHost || isPortal(child)) setOwner(child, root);
      return root;
    },
    detach(parent, child) {
      if (isPortal(parent)) return null;
      if (child.subtreeRoot || child.portalHost || isPortal(child)) setOwner(child, null);
      return invalidate(parent);
    },
    forget(rec) {
      if (rec.kind === TAG_ID.Svg) dirtySvgs.delete(rec);
      else if (rec.type === 'swiftui-host') {
        dirtySwiftUis.delete(rec);
        if (rec.portals?.length) {
          while (rec.portals.length > 0) detachPortal(rec.portals[rec.portals.length - 1]);
        }
      } else if (isPortal(rec)) detachPortal(rec);
    },
    flush() {
      flushDirtySvgs(bn, dirtySvgs);
      if (useNativeSwiftUi) flushDirtySwiftUis(bn, dirtySwiftUis);
    },
  };
}
