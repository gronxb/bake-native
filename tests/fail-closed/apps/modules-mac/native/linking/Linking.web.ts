// Linking on the web: http(s) URLs open in a new tab (window.open); other schemes (mailto:, tel:,
// custom) go through location so the browser hands them to their app. The page's URL is the
// initial URL. A browser has no settings page for a site that a page can open: openSettings and
// openNotificationSettings reject with E_UNAVAILABLE. Spec: Linking.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { Linking } from './Linking.native';

function failure(code: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

const BLOCKED = /^(javascript|data|blob|about|file):$/;

function parse(where: string, url: string): URL {
  let parsed: URL | null = null;
  try { parsed = new URL(url); } catch {}
  if (!parsed) throw failure('E_ARGUMENT', `${where}: "${url}" is not an absolute URL`);
  if (BLOCKED.test(parsed.protocol)) throw failure('E_ARGUMENT', `${where}: ${parsed.protocol} URLs cannot be opened`);
  return parsed;
}

const initial = globalThis.location?.href || null;

const web: Linking = {
  async openURL(url) {
    const parsed = parse('Linking.openURL', url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (typeof globalThis.open !== 'function') {
        throw failure('E_UNAVAILABLE', 'Linking.openURL: this environment cannot open URLs (no window.open)');
      }
      const opened = globalThis.open(parsed.href, '_blank');
      if (!opened) throw failure('E_PERMISSION', 'Linking.openURL: the browser blocked the new tab (call openURL from a click or key handler)');
      try { opened.opener = null; } catch {}
      return;
    }
    if (!globalThis.location) {
      throw failure('E_UNAVAILABLE', 'Linking.openURL: this environment has no location to navigate');
    }
    try {
      globalThis.location.href = parsed.href;
    } catch (e) {
      throw failure('E_FAILED', `Linking.openURL: could not navigate to ${parsed.href} (${e instanceof Error ? e.message : String(e)})`, e);
    }
  },
  async canOpenURL(url) {
    let parsed: URL;
    try { parsed = parse('Linking.canOpenURL', url); } catch { return false; }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return typeof globalThis.open === 'function';
    }
    return !!globalThis.location;
  },
  async getInitialURL() {
    return initial;
  },
  getInitialURLSync() {
    return initial;
  },
  async openSettings() {
    throw failure('E_UNAVAILABLE', 'Linking.openSettings: a web page cannot open the browser\'s site settings');
  },
  async openNotificationSettings() {
    throw failure('E_UNAVAILABLE', 'Linking.openNotificationSettings: a web page cannot open the browser\'s site settings');
  },
};

registerWebModule('Linking', web);
