// Where the web dev error screen is drawn: above the layers of the app, whatever opens later.

/**
 * Puts `host` in the browser's top layer and keeps it highest there. The browser stacks popovers in the
 * order they are shown, so each one that opens later puts the error screen on top again. Without popovers
 * the z-index of the screen decides. The browser client embeds this function's source, so it must not use
 * anything from outside its body.
 */
export function keepOnTop(host: HTMLElement): void {
  if (!host.showPopover) return;
  host.popover = 'manual';
  const raise = () => {
    if (!host.isConnected) return document.removeEventListener('beforetoggle', later, true);
    if (host.matches(':popover-open')) host.hidePopover();
    host.showPopover();
  };
  const later = (event: ToggleEvent) => {
    if (event.newState === 'open' && event.target !== host) queueMicrotask(raise);
  };
  document.addEventListener('beforetoggle', later, true);
  raise();
}
