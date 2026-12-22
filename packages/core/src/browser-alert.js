// Window.alert blocks the event loop and cannot be closed by a disposing
// root. Keep the browser's one/two-choice mapping in a closeable dialog.
export function browserAlert(page) {
  let close;
  function open(text, confirm) {
    return new Promise((resolve) => {
      const dialog = page.createElement('dialog');
      const message = page.createElement('p');
      message.textContent = text;
      message.style.cssText = 'white-space:pre-wrap;margin:0 0 1rem;overflow-wrap:anywhere';
      dialog.style.cssText =
        'margin:auto;padding:1.25rem;border:0;border-radius:12px;box-shadow:0 6px 32px #0004;max-width:min(28rem,85vw);font:menu;color:CanvasText;background:Canvas';
      dialog.setAttribute('aria-label', text);
      dialog.append(message);
      const actions = page.createElement('div');
      actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
      close = (accepted) => {
        dialog.close();
        dialog.remove();
        resolve(accepted);
      };
      const button = (label, accepted) => {
        const item = page.createElement('button');
        item.type = 'button';
        item.textContent = label;
        item.style.cssText = 'padding:8px 16px;border-radius:6px;background:ButtonFace;color:ButtonText;cursor:pointer';
        item.onclick = () => close(accepted);
        item.autofocus = accepted;
        actions.append(item);
      };
      if (confirm) button('Cancel', false);
      button('OK', true);
      dialog.append(actions);
      dialog.oncancel = (event) => {
        event.preventDefault();
        close(false);
      };
      page.body.append(dialog);
      dialog.showModal();
    });
  }
  return {
    os: 'web',
    canPresent: () => Boolean(page.body && page.defaultView?.HTMLDialogElement?.prototype.showModal),
    alert: (text) => open(text, false),
    confirm: (text) => open(text, true),
    dismiss: () => close(),
  };
}
