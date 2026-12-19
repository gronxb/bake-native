import { ATTACH_ABORT_ALGORITHM, CHECK_ABORT_SIGNAL_BRAND } from './web-events.js';

// BakeAbortSignal's abort steps run before user abort listeners, even when a listener
// stops immediate propagation. A host-provided AbortSignal has only the public API.
function checkSignal(signal) {
  if (signal?.[CHECK_ABORT_SIGNAL_BRAND]?.()) return;
  const prototype = globalThis.AbortSignal?.prototype;
  const getter = prototype && Object.getOwnPropertyDescriptor(prototype, 'aborted')?.get;
  if (!getter) throw new TypeError('addEventListener requires an AbortSignal');
  getter.call(signal);
}

// One event type. Element hosts already separate capture by key, while document
// stores both phases together. Dispatchers snapshot these callable registrations.
export class NativeListenerList {
  constructor(onEmpty) {
    this.entries = new Set();
    this.onEmpty = onEmpty;
  }

  get size() {
    return this.entries.size;
  }

  [Symbol.iterator]() {
    return this.entries.values();
  }

  find(fn, capture) {
    for (const entry of this.entries) {
      if (entry.fn === fn && entry.capture === capture) return entry;
    }
  }

  add(fn, options, capture = false) {
    const once = !!options?.once;
    const signal = options?.signal;
    if (signal !== undefined) checkSignal(signal);
    if (fn == null || signal?.aborted || this.find(fn, capture)) return false;

    const entries = this.entries;
    const remove = () => {
      if (!entries.delete(entry)) return;
      entry.detach?.();
      if (!entries.size) this.onEmpty?.();
    };
    const entry = function (event) {
      // Removing and re-adding the same callback cannot revive a stale snapshot.
      if (!entries.has(entry)) return;
      if (once) remove();
      if (typeof fn === 'function') fn.call(this, event);
      else fn.handleEvent(event);
    };
    entry.fn = fn;
    entry.capture = capture;
    entry.remove = remove;
    if (signal) {
      if (signal[ATTACH_ABORT_ALGORITHM]) {
        entry.detach = signal[ATTACH_ABORT_ALGORITHM](remove);
      } else {
        signal.addEventListener('abort', remove, { once: true });
        entry.detach = () => signal.removeEventListener('abort', remove);
      }
    }
    entries.add(entry);
    return true;
  }

  remove(fn, capture = false) {
    this.find(fn, capture)?.remove();
  }

  // A destroyed target no longer has a native handler mask to update.
  clear() {
    for (const entry of this.entries) entry.detach?.();
    this.entries.clear();
  }
}
