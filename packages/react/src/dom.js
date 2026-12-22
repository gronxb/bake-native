// `react-dom` on native targets (`bake build` resolves the package here): the two entry points
// component libraries call. A portal renders after the screen, in the root of the same React tree.
import { flushSync, rootPortal } from './native-reconciler.js';

export { flushSync };

export function createPortal(children, container, key) {
  if (container != null) {
    throw new TypeError(
      'createPortal into a container is not supported on native targets: a portal renders after the screen. Instead: omit the container (createPortal(children)) or use <Overlay> / <Modal>.',
    );
  }
  if (globalThis.__bakeBaking || globalThis.__bakeBakePreview) {
    throw new Error(
      'createPortal ran in the first render. A baked first frame holds no portal. Instead: render it after the first commit, from state set in useLayoutEffect or an event handler.',
    );
  }
  return rootPortal(children, key);
}

export default { createPortal, flushSync };
