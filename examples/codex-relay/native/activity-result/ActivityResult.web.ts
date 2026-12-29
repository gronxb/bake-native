// ActivityResult on the web: <input type="file"> for media/document/camera pickers and
// window.open for browser & OAuth session flows. Spec: ActivityResult.native.ts.
import { registerWebModule } from '@bake-native/core';
import type {
  ActivityResult,
  AuthSessionResult,
  BrowserResult,
  DocumentPickerResult,
  PickedDocument,
  PickerResult,
} from './ActivityResult.native';

function failure(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

const RFC3986_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const BLOCKED_REDIRECT_SCHEMES = new Set(['javascript', 'data', 'blob', 'about']);

function validateQuality(quality: number | undefined, where: string) {
  if (quality !== undefined && (typeof quality !== 'number' || !Number.isFinite(quality) || quality < 0 || quality > 1)) {
    throw failure('E_ARGUMENT', `${where}: quality must be between 0 and 1`);
  }
}

function validateSelectionLimit(limit: number | undefined, where: string) {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw failure('E_ARGUMENT', `${where}: selectionLimit must be an integer >= 1`);
  }
}

function validateHttpUrl(raw: string, where: string): URL {
  if (/\s/.test(raw) || !/^https?:\/\//i.test(raw)) {
    throw failure('E_ARGUMENT', `${where}: "${raw}" must be an http:// or https:// URL`);
  }
  let parsed: URL | null = null;
  try {
    parsed = new URL(raw);
  } catch {}
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw failure('E_ARGUMENT', `${where}: "${raw}" must be an http:// or https:// URL`);
  }
  return parsed;
}

function validateRedirectUrl(raw: string, where: string): string {
  if (/\s/.test(raw)) {
    throw failure('E_ARGUMENT', `${where}: invalid redirectUrl "${raw}"`);
  }
  const match = RFC3986_SCHEME_RE.exec(raw);
  if (!match) {
    throw failure('E_ARGUMENT', `${where}: invalid redirectUrl "${raw}"`);
  }
  const scheme = match[1]!.toLowerCase();
  if (BLOCKED_REDIRECT_SCHEMES.has(scheme)) {
    throw failure('E_ARGUMENT', `${where}: disallowed redirectUrl scheme "${scheme}:"`);
  }
  return scheme;
}

function pickFiles(opts: { accept: string; multiple?: boolean; capture?: string }): Promise<File[] | null> {
  const doc = globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    return Promise.reject(failure('E_UNAVAILABLE', 'ActivityResult: file picker requires a browser document'));
  }
  return new Promise((resolve) => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = opts.accept;
    input.multiple = !!opts.multiple;
    if (opts.capture) input.setAttribute('capture', opts.capture);
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    const cleanup = () => {
      input.remove();
    };
    const finish = (files: File[] | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(files);
    };

    input.addEventListener('change', () => {
      const list = input.files ? Array.from(input.files) : [];
      finish(list.length ? list : null);
    });
    input.addEventListener('cancel', () => finish(null));

    doc.body?.appendChild(input);
    input.click();
  });
}

function pickedFiles(files: File[], limit = files.length): PickedDocument[] {
  const assets: PickedDocument[] = [];
  try {
    for (const file of files) {
      if (assets.length === limit) break;
      assets.push({
        name: file.name,
        mimeType: file.type || undefined,
        size: file.size,
        uri: URL.createObjectURL(file),
      });
    }
    return assets;
  } catch (error) {
    // A rejected selection never reaches the caller that normally releases these URLs.
    for (const asset of assets) URL.revokeObjectURL(asset.uri);
    throw error;
  }
}

const web: ActivityResult = {
  async pickMedia(options): Promise<PickerResult> {
    validateSelectionLimit(options?.selectionLimit, 'ActivityResult.pickMedia');
    validateQuality(options?.quality, 'ActivityResult.pickMedia');
    const kind = options?.kind ?? 'all';
    const accept = kind === 'images' ? 'image/*' : kind === 'videos' ? 'video/*' : 'image/*,video/*';
    const limit = options?.multiple ? options.selectionLimit : 1;
    const files = await pickFiles({ accept, multiple: options?.multiple && limit !== 1 });
    if (!files || !files.length) return { canceled: true, assets: [] };
    return { canceled: false, assets: pickedFiles(files, limit) };
  },

  async captureMedia(options): Promise<PickerResult> {
    validateQuality(options?.quality, 'ActivityResult.captureMedia');
    const accept = options?.kind === 'video' ? 'video/*' : 'image/*';
    const capture = options?.camera === 'front' ? 'user' : 'environment';
    const files = await pickFiles({ accept, multiple: false, capture });
    if (!files || !files.length) return { canceled: true, assets: [] };
    return { canceled: false, assets: pickedFiles(files, 1) };
  },

  async pickDocument(options): Promise<DocumentPickerResult> {
    const accept = options?.mimeTypes?.length ? options.mimeTypes.join(',') : '*/*';
    const files = await pickFiles({ accept, multiple: options?.multiple });
    if (!files || !files.length) return { canceled: true, assets: [] };
    return { canceled: false, assets: pickedFiles(files, options?.multiple ? undefined : 1) };
  },

  async openBrowser(url): Promise<BrowserResult> {
    const parsed = validateHttpUrl(url, 'ActivityResult.openBrowser');
    if (typeof globalThis.open !== 'function') {
      throw failure('E_UNAVAILABLE', 'ActivityResult.openBrowser: window.open is unavailable');
    }
    const win = globalThis.open(parsed.href, '_blank', 'noopener,noreferrer');
    if (!win) return { type: 'cancel' };
    return { type: 'opened' };
  },

  async openAuthSession(url, redirectUrl): Promise<AuthSessionResult> {
    const parsed = validateHttpUrl(url, 'ActivityResult.openAuthSession');
    const redirectScheme = validateRedirectUrl(redirectUrl, 'ActivityResult.openAuthSession');
    if (typeof globalThis.open !== 'function') {
      throw failure('E_UNAVAILABLE', 'ActivityResult.openAuthSession: window.open is unavailable');
    }

    const allowedOrigins = new Set<string>();
    const pageOrigin = globalThis.location?.origin;
    if (pageOrigin && pageOrigin !== 'null') allowedOrigins.add(pageOrigin);
    if (redirectScheme === 'http' || redirectScheme === 'https') {
      try {
        const redirectOrigin = new URL(redirectUrl).origin;
        if (redirectOrigin && redirectOrigin !== 'null') allowedOrigins.add(redirectOrigin);
      } catch {}
    }

    const popup = globalThis.open(parsed.href, '_blank', 'width=500,height=700');
    if (!popup) return { type: 'cancel' };

    return new Promise<AuthSessionResult>((resolve) => {
      let done = false;
      const finish = (res: AuthSessionResult) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        globalThis.removeEventListener?.('message', onMessage);
        try {
          if (!popup.closed) popup.close();
        } catch {}
        resolve(res);
      };

      const onMessage = (event: MessageEvent) => {
        if (!event.origin || event.origin === 'null' || !allowedOrigins.has(event.origin)) {
          return;
        }
        const data = event.data as { url?: unknown } | string | null;
        const candidate = typeof data === 'string' ? data : typeof data?.url === 'string' ? data.url : null;
        if (candidate && candidate.startsWith(redirectUrl)) {
          finish({ type: 'success', url: candidate });
        }
      };
      globalThis.addEventListener?.('message', onMessage);

      const timer = setInterval(() => {
        try {
          if (popup.closed) {
            finish({ type: 'dismissed' });
            return;
          }
          const href = popup.location?.href;
          if (href && href.startsWith(redirectUrl)) {
            finish({ type: 'success', url: href });
          }
        } catch {
          // Cross-origin until redirect returns to same origin.
        }
      }, 250);
    });
  },
};

registerWebModule('ActivityResult', web);
