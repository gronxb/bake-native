// Reads what a person types or pastes to add a server: a whole pairing link, or an address and a
// code. Follows T3 Code, apps/mobile/src/features/connection/pairing.ts (MIT, Copyright (c) 2026
// T3 Tools Inc.); the hosted links of T3 Connect are left out.
const withoutEndSlash = (url: URL) => url.toString().replace(/\/$/, '');

/** Numbers and localhost have no certificate, so they get http; a name gets https. */
function defaultScheme(address: string): 'http' | 'https' {
  const host = address.replace(/[/?#].*$/, '').replace(/:\d+$/, '');
  return host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host === 'localhost' ? 'http' : 'https';
}

export function parsePairingLink(text: string): { readonly address: string; readonly code: string } {
  const trimmed = text.trim();
  if (!trimmed.includes('://')) return { address: trimmed, code: '' };
  try {
    const url = new URL(trimmed);
    const code = new URLSearchParams(url.hash.slice(1)).get('token') ?? url.searchParams.get('token') ?? '';
    url.hash = '';
    url.search = '';
    url.pathname = '/';
    return { address: withoutEndSlash(url), code };
  } catch {
    return { address: trimmed, code: '' };
  }
}

export function buildPairingLink(address: string, code: string): string {
  const host = address.trim();
  const url = new URL(host.includes('://') ? host : `${defaultScheme(host)}://${host}`);
  // The code goes to the address shown, so a query cannot name another destination.
  url.search = '';
  url.hash = new URLSearchParams([['token', code.trim()]]).toString();
  return url.toString();
}
