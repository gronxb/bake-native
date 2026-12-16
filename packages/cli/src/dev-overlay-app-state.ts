// What the web dev error overlay says about the running app, next to the error it shows.

/** The element the generated web entry mounts the app into, whichever renderer draws it. */
export const WEB_APP_ROOT_ID = 'root';

/**
 * Whether the app is gone from the page: its root is there but holds nothing. A render error that
 * nothing caught makes the renderer unmount the whole tree, which leaves the root empty, while an
 * error thrown from an event handler leaves the app and its state in place. A page without the
 * root says nothing either way, so it counts as mounted. The browser client embeds this function's
 * source, so it must not use anything from outside its body.
 */
export function appUnmountedFrom(root: { hasChildNodes(): boolean } | null): boolean {
  return root !== null && !root.hasChildNodes();
}
