// Share on the web: navigator.share (Web Share API); where the browser has none, or cannot share
// this data, the text and URL go to the clipboard and the action is 'copied'. Spec: Share.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { Share, ShareContent } from './Share.native';

function failure(code: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

function shareable(data: ShareContent): boolean {
  const nav = globalThis.navigator;
  if (typeof nav?.share !== 'function') return false;
  try { return typeof nav.canShare === 'function' ? nav.canShare(data) : true; } catch { return false; }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const web: Share = {
  async share(input) {
    if (!input?.text && !input?.url) throw failure('E_ARGUMENT', 'Share.share: nothing to share (give text or url)');
    // An absolute URL, normalized as the browser sends it (spaces escaped).
    let url: string | undefined;
    if (input.url) {
      try { url = new URL(input.url).href; } catch { throw failure('E_ARGUMENT', `Share.share: "${input.url}" is not an absolute URL`); }
    }
    const data: ShareContent = { ...input, ...(url ? { url } : {}) };
    if (shareable(data)) {
      try {
        await globalThis.navigator.share(data);
        return { action: 'shared' };
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return { action: 'dismissed' };
        throw failure('E_FAILED', `Share.share: ${errorMessage(e)}`, e);
      }
    }
    const text = [data.text, data.url].filter(Boolean).join('\n');
    try {
      await globalThis.navigator.clipboard.writeText(text);
    } catch (e) {
      throw failure('E_UNAVAILABLE', `Share.share: this browser has no share sheet, and copying instead failed (${errorMessage(e)})`, e);
    }
    return { action: 'copied' };
  },
};

registerWebModule('Share', web);
