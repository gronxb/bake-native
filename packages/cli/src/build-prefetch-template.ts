// Pure differential-probing template construction, joint verification, and static fail-closed
// validation for Frame-0 baked `fetch()` prefetches.

export type PrefetchSlotKind = 'param' | 'search' | 'prop' | 'storage';
export type PrefetchSlotSource = 'param' | 'search' | 'rootProp' | 'hostProp' | 'storage';

export interface PrefetchSpec {
  method: 'GET' | 'HEAD';
  url: string;
  headers?: Record<string, string>;
  require?: string[];
  credentials?: 'omit' | 'same-origin' | 'include';
  ttlMs?: number;
}

export interface CapturedFetch {
  method: string;
  url: string;
  headers: Record<string, string>;
  credentials: 'omit' | 'same-origin' | 'include';
  hasBody: boolean;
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
}

export interface SpanMatch {
  start: number;
  end: number;
  encode: boolean;
}

export type SlotDiffResult =
  | { status: 'unchanged' }
  | { status: 'matched'; spans: SpanMatch[] }
  | { status: 'transformed' };

export const MAX_PREFETCHES_PER_SCREEN = 4;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '10.0.2.2']);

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
    };
  }
  return {
    a: `alphaProbe${tag}`,
    v1: `bravoProbe${tag}`,
    v2: `charlieProbe${tag}`,
    w: `deltaProbe${tag}`,
    vEnc: `echo/${tag} enc`,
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
    isUrl: boolean;
  },
): SlotDiffResult {
  if (s1 === s2 && baseStr === s1) return { status: 'unchanged' };
  if (s1 === s2) return { status: 'transformed' };

  const tryNeedle = (nBase: string, n1: string, n2: string, implicitEnc: boolean): SpanMatch[] | null => {
    const baseHits = findAllOccurrences(baseStr, nBase);
    if (!baseHits.length) return null;
    const rawSpans = baseHits.map((start) => ({ start, end: start + nBase.length }));
    if (replaceAtSpans(baseStr, rawSpans, n1) !== s1) return null;
    if (replaceAtSpans(baseStr, rawSpans, n2) !== s2) return null;

    let encode = implicitEnc;
    if (!implicitEnc && opts.vEnc !== undefined) {
      if (opts.sEnc !== undefined) {
        const encCandidate = replaceAtSpans(baseStr, rawSpans, encodeURIComponent(opts.vEnc));
        const rawCandidate = replaceAtSpans(baseStr, rawSpans, opts.vEnc);
        if (encCandidate === opts.sEnc) {
          encode = true;
        } else if (rawCandidate === opts.sEnc) {
          encode = false;
        } else {
          // URL normalization (e.g., new URL() turning space into %20 while leaving `/`)
          // vs true encoding: keep raw only if it matches cleanly, else mark transformed.
          return null;
        }
      } else if (opts.isUrl) {
        // Input validator rejected vEnc (e.g. `/^\d+$/`): safe default is `enc:` in path/query,
        // raw at origin (offset 0).
        const allNonOrigin = rawSpans.every((sp) => sp.start > 0);
        encode = allNonOrigin;
      }
    }
    return rawSpans.map((sp) => ({ ...sp, encode }));
  };

  // Try raw match first, then encodeURIComponent match.
  const rawMatch = tryNeedle(baseVal, v1, v2, false);
  if (rawMatch) return { status: 'matched', spans: rawMatch };

  const encBase = encodeURIComponent(baseVal);
  const enc1 = encodeURIComponent(v1);
  const enc2 = encodeURIComponent(v2);
  if (encBase !== baseVal || enc1 !== v1 || enc2 !== v2) {
    const encMatch = tryNeedle(encBase, enc1, enc2, true);
    if (encMatch) return { status: 'matched', spans: encMatch };
  }

  return { status: 'transformed' };
}

export interface MultiSlotReplacement {
  start: number;
  end: number;
  encode: boolean;
  slot: SlotDescriptor;
}

/** Merge non-overlapping slot spans into a `${[enc:]<kind>:<key>[=<default>]}` template string. */
export function buildTemplateFromSpans(baseStr: string, replacements: MultiSlotReplacement[]): string | null {
  if (!replacements.length) return baseStr;
  const sorted = [...replacements].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) return null;
  }
  let out = baseStr;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const { start, end, encode, slot } = sorted[i];
    const encPrefix = encode ? 'enc:' : '';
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
    const encode = rawToken.startsWith('enc:');
    const body = encode ? rawToken.slice(4) : rawToken;
    const eqIdx = body.indexOf('=');
    const keyPart = eqIdx >= 0 ? body.slice(0, eqIdx) : body;
    const defPart = eqIdx >= 0 ? body.slice(eqIdx + 1) : '';
    const val = values[keyPart] || defPart;
    if (!val) return null;
    if (isUrl && out.length === 0 && !encode) {
      out += val.replace(/\/+$/, '');
    } else if (encode) {
      out += encodeURIComponent(val);
    } else {
      out += val;
    }
    rest = after.slice(end + 1);
  }
}

export function urlHasDynamicOrigin(template: string): boolean {
  if (template.startsWith('${')) return true;
  const sep = template.indexOf('://');
  if (sep < 0) return template.includes('${');
  const after = template.slice(sep + 3);
  const end = after.search(/[/?#]/);
  const origin = end < 0 ? after : after.slice(0, end);
  return origin.includes('${');
}

export function specUsesStorage(spec: { url: string; headers?: Record<string, string>; require?: string[] }): boolean {
  const re = /\$\{(?:enc:)?storage:/;
  if (re.test(spec.url)) return true;
  if (spec.headers && Object.values(spec.headers).some((v) => re.test(v))) return true;
  if (spec.require && spec.require.some((r) => r.startsWith('storage:'))) return true;
  return false;
}

export interface StaticValidationIssue {
  id: string;
  message: string;
}

/** Validate a resolved/templated prefetch request fail-closed at build time. */
export function validatePrefetchCapture(
  capture: CapturedFetch,
  templateUrl: string,
  templateHeaders: Record<string, string>,
  require: string[],
): StaticValidationIssue | null {
  const optOut = 'or set prefetch: false in bake.config.ts';
  const method = capture.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return {
      id: 'first-screen-fetch-method',
      message: `first-frame fetch() uses non-idempotent method ${method}; only GET and HEAD can be baked for Frame 0 (defer mutations past hydration, ${optOut})`,
    };
  }
  if (capture.hasBody || capture.unsupportedReason) {
    const detail = capture.unsupportedReason ? ` (${capture.unsupportedReason})` : '';
    return {
      id: 'first-screen-fetch-body',
      message: `first-frame fetch() cannot bake a request body or unsupported option${detail} (${optOut})`,
    };
  }
  const hasDynOrigin = urlHasDynamicOrigin(templateUrl);
  if (!hasDynOrigin) {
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
    if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return {
        id: 'first-screen-fetch-url',
        message: `first-frame fetch() URL ${JSON.stringify(capture.url)} uses cleartext http:// for non-loopback host ${parsed.hostname}; use https:// (${optOut})`,
      };
    }
  } else {
    // Dynamic origin: verify the concrete probed URL is still a valid http(s) URL.
    let parsed: URL;
    try {
      parsed = new URL(capture.url);
    } catch {
      return {
        id: 'first-screen-fetch-url',
        message: `first-frame fetch() URL ${JSON.stringify(capture.url)} is not a valid absolute URL (${optOut})`,
      };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        id: 'first-screen-fetch-url',
        message: `first-frame fetch() URL ${JSON.stringify(capture.url)} must use https:// (${optOut})`,
      };
    }
    if (specUsesStorage({ url: templateUrl, headers: templateHeaders, require }) || capture.credentials === 'include') {
      return {
        id: 'first-screen-fetch-auth-origin',
        message: `first-frame fetch() combines a dynamic URL origin with Storage credentials or credentials: "include"; hardcode the API origin to prevent token exfiltration (${optOut})`,
      };
    }
  }
  return null;
}
