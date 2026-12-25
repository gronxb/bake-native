// Keeps the web dev error overlay above the app, also above a <Modal> in the browser's top layer.

/**
 * Adds the overlay to the page, above everything, with the focus in its panel. A layer that the app opens
 * later would be above it, so the overlay opens again after each one. The browser client embeds this
 * function's source, so it must not use anything from outside its body.
 */
export function showErrorOverlayOnTop(host: HTMLElement): void {
  (document.body || document.documentElement).appendChild(host);
  if (host.showPopover) {
    host.popover = 'manual';
    host.showPopover();
    const raise = (event: Event) => {
      if (!host.isConnected) document.removeEventListener('toggle', raise, true);
      else if (event.target !== host && (event as ToggleEvent).newState === 'open') {
        host.hidePopover();
        host.showPopover();
      }
    };
    document.addEventListener('toggle', raise, true);
  }
  const panel = host.shadowRoot && host.shadowRoot.querySelector<HTMLElement>('.modal');
  if (panel && typeof panel.focus === 'function') {
    try {
      panel.focus();
    } catch {}
  }
}
