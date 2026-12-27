// The Info.plist and the entitlements of a packaged macOS app.
import { readFileSync } from 'node:fs';

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** `hidden`: the app has no icon in the Dock. */
export function macInfoPlist(strings: Readonly<Record<string, string>>, hidden: boolean): string {
  const entries = Object.entries(strings).map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${entries.join('')}${hidden ? '<key>LSUIElement</key><true/>' : ''}</dict></plist>
`;
}

/** Those of `wanted` that the entitlements file does not set to true. */
export function missingEntitlements(plist: string, wanted: readonly string[]): string[] {
  const text = plist.replace(/<!--[\s\S]*?-->/g, '');
  const on = new Set([...text.matchAll(/<key>\s*([^<]*?)\s*<\/key>\s*<true\s*\/>/g)].map(([, key]) => key));
  return wanted.filter((key) => !on.has(key));
}

/** The app signs with its own file. BakeNative does not change that file, so it must have what the config asks for. */
export function checkOwnEntitlements(
  plan: { adHoc: boolean; entitlementsPath?: string } | undefined,
  wanted: readonly string[] = [],
): void {
  const file = plan?.entitlementsPath;
  // An ad-hoc signature carries no entitlements and no Hardened Runtime, which would want them.
  if (!file || plan.adHoc || !wanted.length) return;
  const missing = missingEntitlements(readFileSync(file, 'utf8'), wanted);
  if (!missing.length) return;
  throw new Error(
    `${file}: a permission in bake.config.ts needs ${missing.join(', ')}, and this file does not set ` +
      `${missing.length === 1 ? 'it' : 'them'} to true. macOS then refuses the signed app the access. Add to the file:\n` +
      missing.map((key) => `  <key>${key}</key><true/>`).join('\n'),
  );
}
