// What the web dev page does for an app that a render error unmounted, once new JavaScript ran.

/**
 * A render error nothing caught unmounts the whole app and leaves its root empty. React's refresh
 * renders such a root again after a JavaScript update; a renderer that only updates the components
 * still mounted (Octane) has none left. Once new JavaScript ran and the page settled, an app still
 * gone from its root renders again (`render`, through the generated web entry), or the page loads
 * again (`reload`) if nothing can render it. A new error since the update (a refresh that failed
 * again) is that renderer's own: nothing more happens until the next update. The browser client
 * embeds this function's source, so it must not use anything from outside its body.
 */
export function renderAgainAfterUpdate(app: {
  root: { hasChildNodes(): boolean } | null;
  crashedSinceUpdate: boolean;
  canRender: boolean;
}): 'render' | 'reload' | 'none' {
  if (app.crashedSinceUpdate || !app.root || app.root.hasChildNodes()) return 'none';
  return app.canRender ? 'render' : 'reload';
}
