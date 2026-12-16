// When the dev error overlay closes by itself, shared by the native hosts and the web page.
import type { DevErrorKind } from './dev-symbolicate.ts';

/**
 * What a passing round did to the running app: `build` for any build that passed (a stylesheet
 * alone included), `script` once new JavaScript ran (a patch or a JS hot update).
 */
export type DevOverlayEvent = 'build' | 'script';

const DEV_ERROR_KINDS: readonly DevErrorKind[] = ['build', 'hmr', 'runtime', 'unhandledRejection'];

/**
 * A build error is gone once a build passes. An error the app threw (a render error unmounts its
 * tree) is gone only once JavaScript runs again, never after a stylesheet alone. A reload closes
 * every overlay.
 */
export function overlayClosesOn(kind: DevErrorKind, event: DevOverlayEvent): boolean {
  return event === 'script' || kind === 'build';
}

/**
 * The kind whose rule an overlay follows when the dev server itself failed to serve an update
 * (Vite's `vite:error`): none of the update ran, so, like a build error, a passing build clears it.
 */
export const SERVER_ERROR_CLOSES_AS: DevErrorKind = 'build';

/** The kinds each event closes, as data for the browser client. */
export function overlayDismissalTable(): Record<DevOverlayEvent, DevErrorKind[]> {
  const closedBy = (event: DevOverlayEvent) => DEV_ERROR_KINDS.filter((kind) => overlayClosesOn(kind, event));
  return { build: closedBy('build'), script: closedBy('script') };
}

/**
 * Whether a Vite hot update runs new JavaScript. Vite sends a stylesheet imported from a module as
 * a `js-update` too, but applying it only swaps the styles. The browser client embeds this
 * function's source, so it must not use anything from outside its body.
 */
export function hotUpdateRunsScript(update: { type: string; path: string }): boolean {
  const stylesheet = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;
  return update.type === 'js-update' && !stylesheet.test(update.path);
}
