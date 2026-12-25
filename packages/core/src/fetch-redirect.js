// `redirect` of a native fetch. The host stops at a redirect or follows it; what an answer means for
// the caller is decided here.
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

/** Why nothing may be sent with this mode through this host, or undefined. */
export function redirectRefusal(redirect, bn) {
  if (redirect === 'follow') return undefined;
  if (redirect === 'manual') {
    return new TypeError("fetch with redirect: 'manual' is not supported on native targets yet");
  }
  // An app from before `redirect` existed would follow without saying so, and neither the OTA
  // fingerprint nor the host keeps this bundle out of it.
  if (bn.fetchRedirect === true) return undefined;
  return new TypeError("Failed to fetch: the installed app is too old for redirect: 'error', so nothing was sent");
}

/** The error of a request that may not go on from this answer, or undefined. */
export function redirectError(redirect, status) {
  if (redirect !== 'error' || !REDIRECT_STATUS.has(status)) return undefined;
  return new TypeError("Failed to fetch: the server redirected a request with redirect: 'error'");
}
