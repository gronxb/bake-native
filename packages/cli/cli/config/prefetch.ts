import type { BakePrefetchTokenRefreshMapping } from '../../src/config.ts';
import { locate } from './source.ts';
import type { FailFn, ResolvedPrefetchConfig } from './types.ts';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '10.0.2.2']);

/** `prefetch`: a boolean (default true) or `{ enabled?, tokenRefresh? }`. */
export function validatePrefetch(raw: unknown, text: string, fail: FailFn): ResolvedPrefetchConfig {
  if (raw === undefined) return { enabled: true };
  if (typeof raw === 'boolean') return { enabled: raw };
  const at = locate(text, 'prefetch');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(at, `prefetch must be true, false, or { enabled?, tokenRefresh? }, not ${JSON.stringify(raw)}`);
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== 'enabled' && key !== 'tokenRefresh') {
      fail(
        locate(text, key) || at,
        `unknown prefetch option ${JSON.stringify(key)} (expected enabled or tokenRefresh)`,
      );
    }
  }
  const enabled = obj.enabled === undefined ? true : obj.enabled;
  if (typeof enabled !== 'boolean') {
    fail(locate(text, 'enabled') || at, `prefetch.enabled must be true or false, not ${JSON.stringify(enabled)}`);
  }
  if (obj.tokenRefresh === undefined) return { enabled };
  const trAt = locate(text, 'tokenRefresh') || at;
  if (obj.tokenRefresh === null || typeof obj.tokenRefresh !== 'object' || Array.isArray(obj.tokenRefresh)) {
    fail(trAt, 'prefetch.tokenRefresh must be an object with url and mappings');
  }
  const tr = obj.tokenRefresh as Record<string, unknown>;
  for (const key of Object.keys(tr)) {
    if (!['url', 'method', 'headers', 'body', 'require', 'when', 'onFailure', 'mappings'].includes(key)) {
      fail(locate(text, key) || trAt, `unknown prefetch.tokenRefresh option ${JSON.stringify(key)}`);
    }
  }
  if (typeof tr.url !== 'string' || !tr.url.trim() || /[\r\n\0]/.test(tr.url)) {
    fail(locate(text, 'url') || trAt, 'prefetch.tokenRefresh.url must be a non-empty static https:// URL');
  }
  const trUrl = tr.url.trim();
  const sep = trUrl.indexOf('://');
  const originEnd = sep >= 0 ? trUrl.slice(sep + 3).search(/[/?#]/) : -1;
  const originPart =
    sep >= 0 ? (originEnd < 0 ? trUrl.slice(sep + 3) : trUrl.slice(sep + 3, sep + 3 + originEnd)) : trUrl;
  if (trUrl.startsWith('${') || (sep >= 0 && trUrl.slice(0, sep).includes('${')) || originPart.includes('${')) {
    fail(locate(text, 'url') || trAt, 'prefetch.tokenRefresh.url must have a static origin (no ${...} in scheme/host)');
  }
  if (!trUrl.startsWith('/')) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trUrl);
    } catch {
      fail(locate(text, 'url') || trAt, `prefetch.tokenRefresh.url is not a valid URL: ${JSON.stringify(trUrl)}`);
    }
    if (
      (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      fail(
        locate(text, 'url') || trAt,
        'prefetch.tokenRefresh.url must be an https:// (or loopback http://) URL without userinfo',
      );
    }
    if (parsedUrl.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
      fail(locate(text, 'url') || trAt, 'prefetch.tokenRefresh.url must use https:// for non-loopback hosts');
    }
  }
  const method = tr.method === undefined ? 'POST' : tr.method;
  if (method !== 'GET' && method !== 'POST') {
    fail(
      locate(text, 'method') || trAt,
      `prefetch.tokenRefresh.method must be 'GET' or 'POST', not ${JSON.stringify(method)}`,
    );
  }
  const when = tr.when === undefined ? 'on401' : tr.when;
  if (when !== 'on401' && when !== 'always') {
    fail(
      locate(text, 'when') || trAt,
      `prefetch.tokenRefresh.when must be 'on401' or 'always', not ${JSON.stringify(when)}`,
    );
  }
  const onFailure = tr.onFailure === undefined ? 'useStoredHeaders' : tr.onFailure;
  if (onFailure !== 'useStoredHeaders' && onFailure !== 'skip') {
    fail(
      locate(text, 'onFailure') || trAt,
      `prefetch.tokenRefresh.onFailure must be 'useStoredHeaders' or 'skip', not ${JSON.stringify(onFailure)}`,
    );
  }
  let headers: Record<string, string> | undefined;
  if (tr.headers !== undefined) {
    if (!tr.headers || typeof tr.headers !== 'object' || Array.isArray(tr.headers)) {
      fail(locate(text, 'headers') || trAt, 'prefetch.tokenRefresh.headers must be a string map');
    }
    headers = {};
    for (const [k, v] of Object.entries(tr.headers as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9-]+$/.test(k) || typeof v !== 'string' || /[\r\n\0]/.test(v)) {
        fail(
          locate(text, k) || trAt,
          `prefetch.tokenRefresh.headers[${JSON.stringify(k)}] must be a valid header string`,
        );
      }
      headers[k] = v;
    }
  }
  let body: string | undefined;
  if (tr.body !== undefined) {
    if (typeof tr.body !== 'string' || tr.body.includes('\0') || Buffer.byteLength(tr.body, 'utf8') > 65536) {
      fail(
        locate(text, 'body') || trAt,
        'prefetch.tokenRefresh.body must be a UTF-8 string <= 64 KiB without NUL bytes',
      );
    }
    if (method !== 'POST' && tr.body.length > 0) {
      fail(locate(text, 'body') || trAt, 'prefetch.tokenRefresh.body is only allowed when method is POST');
    }
    if (tr.body.length > 0) body = tr.body;
  }
  let require: string[] | undefined;
  if (tr.require !== undefined) {
    if (!Array.isArray(tr.require) || tr.require.some((r) => typeof r !== 'string' || !r.includes(':'))) {
      fail(locate(text, 'require') || trAt, 'prefetch.tokenRefresh.require must be an array of "<kind>:<key>" strings');
    }
    require = tr.require as string[];
  }
  if (!Array.isArray(tr.mappings) || tr.mappings.length === 0 || tr.mappings.length > 4) {
    fail(
      locate(text, 'mappings') || trAt,
      'prefetch.tokenRefresh.mappings must be a non-empty array of at most 4 mappings',
    );
  }
  const mappings: BakePrefetchTokenRefreshMapping[] = [];
  for (let i = 0; i < tr.mappings.length; i++) {
    const item = tr.mappings[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}] must be an object`);
    }
    if (typeof item.header !== 'string' || !/^[A-Za-z0-9-]+$/.test(item.header.trim())) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].header must be a valid HTTP header name`);
    }
    if (typeof item.jsonPath !== 'string' || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(item.jsonPath.trim())) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].jsonPath must be a dot-separated JSON key path`);
    }
    if (
      item.valueTemplate !== undefined &&
      (typeof item.valueTemplate !== 'string' || !item.valueTemplate.trim() || /[\r\n\0]/.test(item.valueTemplate))
    ) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].valueTemplate must be a non-empty single-line string`);
    }
    if (
      item.storageKey !== undefined &&
      (typeof item.storageKey !== 'string' || !item.storageKey.trim() || /[\r\n\0]/.test(item.storageKey))
    ) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].storageKey must be a non-empty string`);
    }
    mappings.push({
      header: item.header.trim(),
      jsonPath: item.jsonPath.trim(),
      ...(typeof item.valueTemplate === 'string' ? { valueTemplate: item.valueTemplate } : {}),
      ...(typeof item.storageKey === 'string' ? { storageKey: item.storageKey.trim() } : {}),
    });
  }
  return {
    enabled,
    tokenRefresh: {
      url: trUrl,
      method,
      ...(headers ? { headers } : {}),
      ...(body ? { body } : {}),
      ...(require ? { require } : {}),
      when,
      onFailure,
      mappings,
    },
  };
}
