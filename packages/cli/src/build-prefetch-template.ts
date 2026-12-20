// Pure differential-probing template construction, joint verification, and static fail-closed
// validation for Frame-0 baked `fetch()` prefetches.

export type PrefetchSlotKind = 'param' | 'search' | 'prop' | 'storage';
export type PrefetchSlotSource = 'param' | 'search' | 'rootProp' | 'hostProp' | 'storage';
export type SlotEncodeMode = 'raw' | 'enc' | 'json';

export interface PrefetchSpec {
  method: 'GET' | 'HEAD' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  require?: string[];
  credentials?: 'omit' | 'same-origin' | 'include';
  ttlMs?: number;
}

export interface CapturedFetch {
  method: string;
  url: string;
  /** Before the web Request resolved a relative string against the probe location. */
  inputUrl?: string;
  headers: Record<string, string>;
  body: string | null;
  credentials: 'omit' | 'same-origin' | 'include';
  hasBody: boolean;
  hasNonStringBody?: boolean;
  unsupportedReason?: string | null;
  stack: string;
}

export interface SlotDescriptor {
  kind: PrefetchSlotKind;
  key: string;
  source: PrefetchSlotSource;
  defaultValue?: string;
  isOrigin?: boolean;
}

export interface ProbeValues {
  a: string;
  v1: string;
  v2: string;
  w: string;
  vEnc?: string;
  vJson?: string;
}

export interface SpanMatch {
  start: number;
  end: number;
  encode: SlotEncodeMode;
}

export type SlotDiffResult =
  | { status: 'unchanged' }
  | { status: 'matched'; spans: SpanMatch[] }
  | { status: 'transformed' };

export const MAX_PREFETCHES_PER_SCREEN = 4;
export const MAX_PREFETCH_BODY_BYTES = 64 * 1024;
export const WEB_PROBE_ORIGIN = 'https://bake-web.invalid';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '10.0.2.2']);

export function encodeJsonString(val: string): string {
  return JSON.stringify(val).slice(1, -1);
}

export function slotId(slot: Pick<SlotDescriptor, 'kind' | 'key'>): string {
  return `${slot.kind}:${slot.key}`;
}

export function isOriginLike(value: string | undefined): boolean {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

/** Pick deterministic, shape-matched concrete probe values for differential probing. */
export function pickProbeValues(slot: SlotDescriptor, idx: number): ProbeValues {
  const tag = String(idx + 1);
  if (slot.isOrigin || isOriginLike(slot.defaultValue)) {
    return {
      a: `https://alpha${tag}.bake-probe.invalid`,
      v1: `https://bravo${tag}.bake-probe.invalid`,
      v2: `https://charlie${tag}.bake-probe.invalid`,
      w: `https://delta${tag}.bake-probe.invalid`,
    };
  }
  if (slot.defaultValue && /^\d+$/.test(slot.defaultValue)) {
    const off = idx * 10;
    return {
      a: String(17801 + off),
      v1: String(27802 + off),
      v2: String(37803 + off),
      w: String(47809 + off),
      vEnc: `echo/${tag} enc`,
      vJson: `echo/${tag} "q"\\j`,
    };
  }
  return {
    a: `alphaProbe${tag}`,
    v1: `bravoProbe${tag}`,
    v2: `charlieProbe${tag}`,
    w: `deltaProbe${tag}`,
    vEnc: `echo/${tag} enc`,
    vJson: `echo/${tag} "q"\\j`,
  };
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const out: number[] = [];
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx < 0) break;
    out.push(idx);
    pos = idx + needle.length;
  }
  return out;
}

function replaceAtSpans(base: string, spans: { start: number; end: number }[], replacement: string): string {
  let out = base;
  for (let i = spans.length - 1; i >= 0; i--) {
    out = out.slice(0, spans[i].start) + replacement + out.slice(spans[i].end);
  }
  return out;
}

/**
 * Given baseline string `baseStr` (with slot = `baseVal`), `s1` (slot = `v1`), and `s2` (slot = `v2`),
 * verify whether the slot maps to exact literal or `encodeURIComponent` spans inside `baseStr`.
 */
export function diffSlotInString(
  baseStr: string,
  baseVal: string,
  s1: string,
  v1: string,
  s2: string,
  v2: string,
  opts: {
    sEnc?: string;
    vEnc?: string;
    sJson?: string;
    vJson?: string;
    kind?: 'url' | 'header' | 'body';
    isUrl?: boolean;
  },
): SlotDiffResult {
  if (s1 === s2 && baseStr === s1) return { status: 'unchanged' };
  if (s1 === s2) return { status: 'transformed' };
  const kind = opts.kind ?? (opts.isUrl ? 'url' : 'header');

  const tryNeedle = (nBase: string, n1: string, n2: string, implicitEnc: SlotEncodeMode): SpanMatch[] | null => {
    const baseHits = findAllOccurrences(baseStr, nBase);
    if (!baseHits.length) return null;
    const rawSpans = baseHits.map((start) => ({ start, end: start + nBase.length }));
    if (replaceAtSpans(baseStr, rawSpans, n1) !== s1) return null;
    if (replaceAtSpans(baseStr, rawSpans, n2) !== s2) return null;

    let encode: SlotEncodeMode = implicitEnc;
    if (implicitEnc === 'raw') {
      if (kind === 'body' && opts.vJson !== undefined && opts.sJson !== undefined) {
        const jsonCandidate = replaceAtSpans(baseStr, rawSpans, encodeJsonString(opts.vJson));
        const encCandidate = replaceAtSpans(baseStr, rawSpans, encodeURIComponent(opts.vJson));
        const rawCandidate = replaceAtSpans(baseStr, rawSpans, opts.vJson);
        if (jsonCandidate === opts.sJson) {
          encode = 'json';
        } else if (encCandidate === opts.sJson) {
          encode = 'enc';
        } else if (rawCandidate === opts.sJson) {
          encode = 'raw';
        } else {
          return null;
        }
      } else if (opts.vEnc !== undefined) {
        if (opts.sEnc !== undefined) {
          const encCandidate = replaceAtSpans(baseStr, rawSpans, encodeURIComponent(opts.vEnc));
          const rawCandidate = replaceAtSpans(baseStr, rawSpans, opts.vEnc);
          if (encCandidate === opts.sEnc) {
            encode = 'enc';
          } else if (rawCandidate === opts.sEnc) {
            encode = 'raw';
          } else {
            return null;
          }
        } else if (kind === 'url') {
          // Input validator rejected vEnc (e.g. `/^\d+$/`): only default to `enc:` inside path/query,
          // NEVER inside scheme or hostname/authority (e.g. `https://${host}/api` with `host:port`).
          const sep = baseStr.indexOf('://');
          const relStart = sep >= 0 ? baseStr.slice(sep + 3).search(/[/?#]/) : baseStr.startsWith('/') ? 0 : -1;
          const pathOrQueryOffset = sep >= 0 ? (relStart >= 0 ? sep + 3 + relStart : -1) : relStart;
          const allInPathOrQuery = pathOrQueryOffset >= 0 && rawSpans.every((sp) => sp.start >= pathOrQueryOffset);
          encode = allInPathOrQuery ? 'enc' : 'raw';
        }
      }
    }
    return rawSpans.map((sp) => ({ ...sp, encode }));
  };

  // Try raw match first, then JSON-escaped (for body), then encodeURIComponent match.
  const rawMatch = tryNeedle(baseVal, v1, v2, 'raw');
  if (rawMatch) return { status: 'matched', spans: rawMatch };

  if (kind === 'body') {
    const jBase = encodeJsonString(baseVal);
    const j1 = encodeJsonString(v1);
    const j2 = encodeJsonString(v2);
    if (jBase !== baseVal || j1 !== v1 || j2 !== v2) {
      const jsonMatch = tryNeedle(jBase, j1, j2, 'json');
      if (jsonMatch) return { status: 'matched', spans: jsonMatch };
    }
  }

  const encBase = encodeURIComponent(baseVal);
  const enc1 = encodeURIComponent(v1);
  const enc2 = encodeURIComponent(v2);
  if (encBase !== baseVal || enc1 !== v1 || enc2 !== v2) {
    const encMatch = tryNeedle(encBase, enc1, enc2, 'enc');
    if (encMatch) return { status: 'matched', spans: encMatch };
  }

  return { status: 'transformed' };
}

export interface MultiSlotReplacement {
  start: number;
  end: number;
  encode: SlotEncodeMode;
  slot: SlotDescriptor;
}

/** Merge non-overlapping slot spans into a `${[enc:|json:]<kind>:<key>[=<default>]}` template string. */
export function buildTemplateFromSpans(baseStr: string, replacements: MultiSlotReplacement[]): string | null {
  if (!replacements.length) return baseStr;
  const sorted = [...replacements].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) return null;
  }
  let out = baseStr;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const { start, end, encode, slot } = sorted[i];
    const encPrefix = encode === 'enc' ? 'enc:' : encode === 'json' ? 'json:' : '';
    const hasDef =
      slot.kind !== 'storage' &&
      typeof slot.defaultValue === 'string' &&
      slot.defaultValue.length > 0 &&
      !slot.defaultValue.includes('}');
    const defSuffix = hasDef ? `=${slot.defaultValue}` : '';
    const token = `\${${encPrefix}${slot.kind}:${slot.key}${defSuffix}}`;
    out = out.slice(0, start) + token + out.slice(end);
  }
  return out;
}

/** Pure JS mirror of Rust `interpolate_template` for Joint Verification (Run J). */
export function renderPrefetchTemplate(
  template: string,
  values: Record<string, string>,
  isUrl: boolean,
): string | null {
  let out = '';
  let rest = template;
  while (true) {
    const start = rest.indexOf('${');
    if (start < 0) {
      out += rest;
      return out;
    }
    out += rest.slice(0, start);
    const after = rest.slice(start + 2);
    const end = after.indexOf('}');
    if (end < 0) return null;
    const rawToken = after.slice(0, end);
    let mode: SlotEncodeMode = 'raw';
    let body = rawToken;
    if (rawToken.startsWith('enc:')) {
      mode = 'enc';
      body = rawToken.slice(4);
    } else if (rawToken.startsWith('json:')) {
      mode = 'json';
      body = rawToken.slice(5);
    }
    const eqIdx = body.indexOf('=');
    const keyPart = eqIdx >= 0 ? body.slice(0, eqIdx) : body;
    const defPart = eqIdx >= 0 ? body.slice(eqIdx + 1) : '';
    const val = values[keyPart] || defPart;
    if (!val) return null;
    if (isUrl && out.length === 0 && mode === 'raw') {
      out += val.replace(/\/+$/, '');
    } else if (mode === 'enc') {
      out += encodeURIComponent(val);
    } else if (mode === 'json') {
      out += encodeJsonString(val);
    } else {
      out += val;
    }
    rest = after.slice(end + 1);
  }
}

export function urlHasDynamicOrigin(template: string): boolean {
  if (template.startsWith('${')) return true;
  if (template.startsWith('/')) return false;
  const sep = template.indexOf('://');
  if (sep < 0) return template.includes('${');
  if (template.slice(0, sep).includes('${')) return true;
  const after = template.slice(sep + 3);
  const end = after.search(/[/?#]/);
  const origin = end < 0 ? after : after.slice(0, end);
  return origin.includes('${');
}

const AUTH_HEADER_NAMES = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'auth',
  'x-api-key',
  'x-auth-token',
]);

export function isAuthHeaderName(name: string): boolean {
  return AUTH_HEADER_NAMES.has(name.trim().toLowerCase());
}

export function specHasDynamicAuthHeader(headers?: Record<string, string>): boolean {
  if (!headers) return false;
  for (const [k, v] of Object.entries(headers)) {
    if (isAuthHeaderName(k) && v.includes('${')) return true;
  }
  return false;
}

export function specUsesStorage(spec: {
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
  require?: string[];
}): boolean {
  const re = /\$\{(?:(?:enc|json):)?storage:/;
  if (re.test(spec.url)) return true;
  if (spec.headers && Object.values(spec.headers).some((v) => re.test(v))) return true;
  if (typeof spec.body === 'string' && re.test(spec.body)) return true;
  if (spec.require && spec.require.some((r) => r.startsWith('storage:'))) return true;
  return false;
}

export interface StaticValidationIssue {
  id: string;
  message: string;
}

export interface PrefetchProbeError {
  name: string;
  message: string;
  stack: string;
}

const WEB_DOM_REF_RE =
  /^(?:document|navigator|history|screen|sessionStorage|indexedDB|HTMLElement|SVGElement|Element|Node|NodeList|DOMParser|MutationObserver|ResizeObserver|IntersectionObserver|XMLHttpRequest|WebSocket|Worker|SharedWorker|ServiceWorker|CSS|CSSStyleSheet|customElements|getComputedStyle|matchMedia|visualViewport|ShadowRoot|Range|Selection|HTMLCanvasElement|CanvasRenderingContext2D|MediaQueryList|AudioContext|Notification|BroadcastChannel|MessageChannel|FileReader|EventSource|DOMMatrix|DOMRect|addEventListener|removeEventListener|dispatchEvent|requestIdleCallback|cancelIdleCallback|getSelection|scrollTo|self|Image|CustomEvent|devicePixelRatio)\s+is not defined$/;

const WEB_DOM_TYPE_RE =
  /^(?:window|globalThis|document|navigator|CSS|visualViewport|customElements|sessionStorage|indexedDB)\.[A-Za-z_$][\w$]* is not a (?:function|constructor)\b/i;

/** Return true when a webMode probe error is caused by accessing an unshimmed browser DOM API. */
export function isWebDomProbeError(err: Pick<PrefetchProbeError, 'name' | 'message'>): boolean {
  const name = String(err.name || '');
  const message = String(err.message || '').trim();
  if (name === 'ReferenceError') return WEB_DOM_REF_RE.test(message);
  if (name === 'TypeError') return WEB_DOM_TYPE_RE.test(message);
  return false;
}

/** Format a concise, actionable build warning when prefetch probing fails before discovering any fetch. */
export function formatPrefetchProbeWarning(opts: {
  error: Pick<PrefetchProbeError, 'name' | 'message'>;
  screenName?: string;
  location?: { file: string; line: number; column: number } | null;
  webMode?: boolean;
}): string {
  const firstLine = String(opts.error.message || '')
    .split('\n')[0]
    .trim();
  const errName = String(opts.error.name || 'Error').trim();
  const summary =
    firstLine && errName && !firstLine.startsWith(`${errName}:`) ? `${errName}: ${firstLine}` : firstLine || errName;
  const prefix = opts.webMode ? 'web prefetch probe failed' : 'first-frame prefetch probe failed';
  const screenPart = opts.screenName ? ` for screen "${opts.screenName}"` : '';
  const locPart = opts.location ? ` at ${opts.location.file}:${opts.location.line}:${opts.location.column}` : '';
  const suffix = opts.webMode
    ? 'first-frame prefetches were skipped'
    : 'first-frame prefetches were skipped (fix the mount error or set prefetch: false in bake.config.ts)';
  return `${prefix}${screenPart}${locPart} (${summary}); ${suffix}`;
}

/** Validate a resolved/templated prefetch request fail-closed at build time. */
export function validatePrefetchCapture(
  capture: CapturedFetch,
  templateUrl: string,
  templateHeaders: Record<string, string>,
  require: string[],
  opts: { templateBody?: string | null; webMode?: boolean } = {},
): StaticValidationIssue | null {
  const optOut = 'or set prefetch: false in bake.config.ts';
  const method = capture.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
    return {
      id: 'first-screen-fetch-method',
      message: `first-frame fetch() uses unsupported method ${method}; only GET, HEAD, and POST can be baked for Frame 0 (defer mutations past hydration, ${optOut})`,
    };
  }
  if (capture.unsupportedReason || capture.hasNonStringBody) {
    const detail = capture.unsupportedReason
      ? ` (${capture.unsupportedReason})`
      : ' (binary or multipart request body)';
    return {
      id: 'first-screen-fetch-body',
      message: `first-frame fetch() cannot bake a non-text request body or unsupported option${detail} (${optOut})`,
    };
  }
  if (method !== 'POST' && capture.hasBody) {
    return {
      id: 'first-screen-fetch-body',
      message: `first-frame ${method} fetch() cannot have a request body (${optOut})`,
    };
  }
  const tplBody = opts.templateBody ?? capture.body ?? null;
  if (typeof tplBody === 'string') {
    if (tplBody.includes('\0')) {
      return {
        id: 'first-screen-fetch-body',
        message: `first-frame POST fetch() body contains NUL bytes and cannot be baked (${optOut})`,
      };
    }
    if (Buffer.byteLength(tplBody, 'utf8') > MAX_PREFETCH_BODY_BYTES) {
      return {
        id: 'first-screen-fetch-body',
        message: `first-frame POST fetch() body exceeds ${MAX_PREFETCH_BODY_BYTES} bytes (${optOut})`,
      };
    }
  }

  // In webMode, same-origin relative URLs ("/api/...") are valid and resolve against location.href at runtime.
  if (opts.webMode && templateUrl.startsWith('/') && !templateUrl.startsWith('//')) {
    return null;
  }

  const hasDynOrigin = urlHasDynamicOrigin(templateUrl);
  let parsed: URL;
  try {
    parsed = new URL(capture.url);
  } catch {
    return {
      id: 'first-screen-fetch-url',
      message: `first-frame fetch() URL ${JSON.stringify(capture.url)} must be an absolute https:// URL (${optOut})`,
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      id: 'first-screen-fetch-url',
      message: `first-frame fetch() URL ${JSON.stringify(capture.url)} uses unsupported scheme ${parsed.protocol} (${optOut})`,
    };
  }
  if (parsed.username || parsed.password) {
    return {
      id: 'first-screen-fetch-url',
      message: `first-frame fetch() URL ${JSON.stringify(capture.url)} must not contain userinfo credentials (${optOut})`,
    };
  }
  if (opts.webMode && parsed.origin === WEB_PROBE_ORIGIN) {
    return {
      id: 'first-screen-fetch-url',
      message: `first-frame web fetch() URL resolved to internal probe origin ${WEB_PROBE_ORIGIN} (${optOut})`,
    };
  }
  if (!hasDynOrigin) {
    if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return {
        id: 'first-screen-fetch-url',
        message: `first-frame fetch() URL ${JSON.stringify(capture.url)} uses cleartext http:// for non-loopback host ${parsed.hostname}; use https:// (${optOut})`,
      };
    }
  } else {
    if (templateUrl.toLowerCase().startsWith('http://') && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return {
        id: 'first-screen-fetch-url',
        message: `first-frame fetch() template ${JSON.stringify(templateUrl)} hardcodes cleartext http:// for a dynamic host; use https:// (${optOut})`,
      };
    }
    if (
      specUsesStorage({ url: templateUrl, headers: templateHeaders, body: tplBody, require }) ||
      specHasDynamicAuthHeader(templateHeaders) ||
      capture.credentials === 'include'
    ) {
      return {
        id: 'first-screen-fetch-auth-origin',
        message: `first-frame fetch() combines a dynamic URL origin with Storage/auth credentials or credentials: "include"; hardcode the API origin to prevent token exfiltration (${optOut})`,
      };
    }
  }
  return null;
}
