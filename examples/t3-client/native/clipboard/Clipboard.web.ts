// Clipboard on the web: navigator.clipboard (secure contexts), with a hidden <textarea> and
// document.execCommand('copy') where the async API is missing or refuses. Spec: Clipboard.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { Clipboard } from './Clipboard.native';

function failure(code: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

function legacyCopy(text: string): boolean {
  const doc = globalThis.document;
  if (!doc?.body || typeof doc.execCommand !== 'function') return false;
  const area = doc.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
  const focused = doc.activeElement as HTMLElement | null;
  doc.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = doc.execCommand('copy'); } catch {}
  area.remove();
  focused?.focus?.();
  return ok;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const web: Clipboard = {
  async writeText(text) {
    const clipboard = globalThis.navigator?.clipboard;
    let error: unknown = null;
    if (typeof clipboard?.writeText === 'function') {
      try { await clipboard.writeText(text); return; } catch (e) { error = e; }
    }
    if (legacyCopy(text)) return;
    throw failure(error ? 'E_PERMISSION' : 'E_FAILED',
      `Clipboard.writeText: ${error ? errorMessage(error) : 'this browser has no clipboard API (navigator.clipboard needs https or localhost)'}`, error ?? undefined);
  },
  async readText() {
    const clipboard = globalThis.navigator?.clipboard;
    if (typeof clipboard?.readText !== 'function') {
      throw failure('E_FAILED', 'Clipboard.readText: this browser cannot read the clipboard (navigator.clipboard.readText needs https or localhost)');
    }
    try { return await clipboard.readText(); } catch (e) { throw failure('E_PERMISSION', `Clipboard.readText: ${errorMessage(e)}`, e); }
  },
};

registerWebModule('Clipboard', web);
