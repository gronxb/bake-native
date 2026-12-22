// Validate and snapshot before enqueue. A caller can reuse the options or
// change the buttons while a previous dialog is still visible.
function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Expected an alert options or button object');
}

function optional(value, type) {
  if (value !== undefined && typeof value !== type) throw new TypeError('Expected alert field of type ' + type);
}

function request(host, title, message, buttons, options) {
  title ??= '';
  message ??= '';
  buttons ??= [];
  options ??= {};
  if (typeof title !== 'string' || typeof message !== 'string' || !Array.isArray(buttons)) {
    throw new TypeError('Expected a string title, string message and array of buttons');
  }
  const { os, showAlert, alert, confirm } = host;
  // Android has three slots. GPUI currently implements three. A browser
  // confirm (or an older host without showAlert) has only two answers.
  const limit = showAlert ? (os === 'ios' ? Infinity : 3) : 2;
  const count = buttons.length;
  if (count > limit) {
    const error = new Error('E_UNSUPPORTED: Alert supports at most ' + limit + ' buttons on ' + os);
    error.code = 'E_UNSUPPORTED';
    throw error;
  }
  record(options);
  const { cancelable = false, onDismiss } = options;
  optional(cancelable, 'boolean');
  optional(onDismiss, 'function');
  const callbacks = [];
  // A label getter can mutate the array. Read exactly the validated slots.
  const choices = Array.from({ length: count }, (_, index) => {
    const button = buttons[index];
    record(button);
    const { text, style = 'default', onPress } = button;
    optional(text, 'string');
    optional(onPress, 'function');
    if (!['default', 'cancel', 'destructive'].includes(style)) throw new TypeError('Invalid alert button style');
    callbacks.push(onPress);
    return { text: text || 'OK', style };
  });
  const presenter = showAlert ?? (count === 2 ? confirm : alert);
  if (typeof presenter !== 'function' || host.canPresent?.() === false) {
    const error = new Error('E_UNAVAILABLE: no alert presenter for this root');
    error.code = 'E_UNAVAILABLE';
    throw error;
  }
  if (showAlert) {
    const payload = JSON.stringify({ title, message, buttons: choices, cancelable });
    return {
      present: () => showAlert(payload, host.dialogId),
      answer(index) {
        if (index === -1 && cancelable) onDismiss?.();
        else if (Number.isInteger(index)) callbacks[index]?.();
      },
    };
  }
  const text = [title, message].filter(Boolean).join('\n');
  if (choices.length === 2) {
    const cancel = choices[1].style === 'cancel' && choices[0].style !== 'cancel' ? 1 : 0;
    return { present: () => confirm(text), answer: (accepted) => callbacks[accepted ? 1 - cancel : cancel]?.() };
  }
  return { present: () => alert(text), answer: () => callbacks[0]?.() };
}

// Keep even the in-flight callback in the queue. Clearing the queue on
// disposal releases it immediately, even if the native promise never settles.
export function createAlertQueue(root, getHost, report) {
  const queue = [];
  async function drain() {
    while (queue.length) {
      try {
        const index = await queue[0].present();
        queue[0]?.answer(index);
      } catch (error) {
        report(error);
      }
      queue.shift();
    }
  }
  return {
    api: {
      alert(...args) {
        if (!root.live) return;
        const host = getHost(root);
        const entry = request(host, ...args);
        entry.dismiss = host.dismiss;
        // Reading user-supplied fields can synchronously tear down the root.
        if (!root.live) return;
        if (queue.push(entry) === 1) void drain();
      },
    },
    dispose() {
      const active = queue[0];
      queue.length = 0;
      active?.dismiss?.();
    },
  };
}
