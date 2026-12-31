// AppInfo on the web: the browser's platform and version (User-Agent Client Hints where the
// browser has them, else the user agent), the page's origin as the id. A web app has no version,
// build number, device model or device name the page can read synchronously: those are null.
// Spec: AppInfo.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { AppInfo } from './AppInfo.native';

const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
const ua = nav?.userAgent ?? '';

/** The OS and its version from the user agent (UA-CH's platform first, which has no version). */
function os(): { name: string; version: string } {
  const v = (re: RegExp) => (re.exec(ua)?.[1] ?? '').replaceAll('_', '.');
  if (/iPhone|iPad|iPod/.test(ua)) return { name: /iPad/.test(ua) ? 'iPadOS' : 'iOS', version: v(/OS (\d+[_.\d]*)/) };
  if (/Android/.test(ua)) return { name: 'Android', version: v(/Android (\d+[.\d]*)/) };
  if (/Windows/.test(ua)) return { name: 'Windows', version: v(/Windows NT (\d+[.\d]*)/) };
  if (/Mac OS X|Macintosh/.test(ua)) return { name: 'macOS', version: v(/Mac OS X (\d+[_.\d]*)/) };
  if (/CrOS/.test(ua)) return { name: 'ChromeOS', version: '' };
  if (/Linux/.test(ua)) return { name: 'Linux', version: '' };
  return { name: nav?.userAgentData?.platform || 'web', version: '' };
}

const { name, version } = os();

const web: AppInfo = {
  appVersion: null,
  buildNumber: null,
  bundleId: globalThis.location?.origin && globalThis.location.origin !== 'null' ? globalThis.location.origin : null,
  deviceModel: null,
  deviceName: null,
  osName: name,
  osVersion: version,
  androidApiLevel: null,
};

registerWebModule('AppInfo', web);
