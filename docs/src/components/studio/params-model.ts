import type { DetectedParam } from './types.ts';

export type BakedParamGroup = 'query' | 'route' | 'param';

export interface ClassifiedBakedParam {
  rawKey: string;
  group: BakedParamGroup;
  name: string;
  label: string;
  fallback: string;
}

export interface GroupedBakedParams {
  query: ClassifiedBakedParam[];
  route: ClassifiedBakedParam[];
  param: ClassifiedBakedParam[];
  all: ClassifiedBakedParam[];
}

export const STUDIO_RESERVED_URL_KEYS = new Set([
  'baked',
  'sample',
  'name',
  'preset',
  'w',
  'h',
  'dark',
  'rtl',
  'safe',
  'bounds',
  'params',
  'screen',
]);

export function classifyBakedParam(p: DetectedParam): ClassifiedBakedParam {
  if (p.key.startsWith('search.')) {
    const name = p.key.slice('search.'.length);
    return { rawKey: p.key, group: 'query', name, label: `?${name}`, fallback: p.fallback };
  }
  if (p.key.startsWith('params.')) {
    const name = p.key.slice('params.'.length);
    return { rawKey: p.key, group: 'route', name, label: `:${name}`, fallback: p.fallback };
  }
  return { rawKey: p.key, group: 'param', name: p.key, label: p.key, fallback: p.fallback };
}

export function groupDetectedParams(detected: readonly DetectedParam[]): GroupedBakedParams {
  const query: ClassifiedBakedParam[] = [];
  const route: ClassifiedBakedParam[] = [];
  const param: ClassifiedBakedParam[] = [];
  const all: ClassifiedBakedParam[] = [];
  for (const item of detected) {
    const c = classifyBakedParam(item);
    all.push(c);
    if (c.group === 'query') query.push(c);
    else if (c.group === 'route') route.push(c);
    else param.push(c);
  }
  return { query, route, param, all };
}

/**
 * Build a `?k=v&...` query string representing the active query/search param values.
 * Includes `search.<key>` values, plus any non-empty plain keys if `includePlain` is true.
 */
export function formatQueryStringFromParams(
  detected: readonly DetectedParam[],
  values: Record<string, string>,
): string {
  const sp = new URLSearchParams();
  const seenNames = new Set<string>();
  const detectedKeys = new Set(detected.map((d) => d.key));

  for (const d of detected) {
    if (!d.key.startsWith('search.')) continue;
    const name = d.key.slice('search.'.length);
    const val = values[d.key];
    if (val !== undefined && val !== '') {
      sp.set(name, val);
      seenNames.add(name);
    }
  }

  for (const [k, v] of Object.entries(values)) {
    if (v === '') continue;
    if (k.startsWith('search.')) {
      const name = k.slice('search.'.length);
      if (!seenNames.has(name)) {
        sp.set(name, v);
        seenNames.add(name);
      }
    } else if (!k.startsWith('params.') && detectedKeys.has(k) && !seenNames.has(k)) {
      // Plain bakedParam keys can also be filled via the query bar when no search.<key> exists
      sp.set(k, v);
      seenNames.add(k);
    }
  }

  const encoded = sp.toString();
  return encoded ? `?${encoded}` : '';
}

/**
 * Apply a pasted/typed query string (e.g. `?tab=recent&q=shoes` or `tab=recent`) onto the
 * current parameter map, preserving `params.*` route params and updating `search.*` (or matching
 * plain `bn:param` keys).
 */
export function applyQueryStringToParams(
  rawQuery: string,
  detected: readonly DetectedParam[],
  current: Record<string, string>,
): Record<string, string> {
  const trimmed = rawQuery.trim();
  const queryBody = trimmed.startsWith('?') ? trimmed.slice(1) : trimmed;
  const sp = new URLSearchParams(queryBody);

  const detectedKeys = new Set(detected.map((d) => d.key));
  const next: Record<string, string> = {};

  // Preserve route (`params.*`) entries from current state
  for (const [k, v] of Object.entries(current)) {
    if (k.startsWith('params.') && v !== '') {
      next[k] = v;
    }
  }

  for (const [name, value] of sp.entries()) {
    const cleanName = name.trim();
    if (!cleanName) continue;
    const searchKey = `search.${cleanName}`;
    if (detectedKeys.has(searchKey)) {
      next[searchKey] = value;
    } else if (detectedKeys.has(cleanName) && !cleanName.startsWith('params.')) {
      next[cleanName] = value;
    } else {
      next[searchKey] = value;
    }
  }

  return next;
}

/**
 * Extract explicit prefixed URL parameters (`q.<name>`, `p.<name>`, `param.<name>`) from a
 * URLSearchParams instance.
 */
export function parsePrefixedUrlParams(sp: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of sp.entries()) {
    if (k.startsWith('q.') && k.length > 2) {
      out[`search.${k.slice(2)}`] = v;
    } else if (k.startsWith('p.') && k.length > 2) {
      out[`params.${k.slice(2)}`] = v;
    } else if (k.startsWith('param.') && k.length > 6) {
      out[k.slice(6)] = v;
    }
  }
  return out;
}

/**
 * Map unreserved plain URL query parameters (e.g. `?tab=wear&id=42`) to detected baked param keys
 * (`search.tab`, `params.id`, or plain `title`). Explicit `baseParams` win over inferred plain params.
 */
export function resolveUrlQueryParamsForDetected(
  search: string,
  detected: readonly DetectedParam[],
  baseParams: Record<string, string> = {},
): Record<string, string> {
  const out: Record<string, string> = { ...baseParams };
  const body = search.startsWith('?') ? search.slice(1) : search;
  if (!body) return out;
  const sp = new URLSearchParams(body);
  const detectedKeys = new Set(detected.map((d) => d.key));

  for (const [k, v] of sp.entries()) {
    if (!k || STUDIO_RESERVED_URL_KEYS.has(k)) continue;
    if (k.startsWith('q.') || k.startsWith('p.') || k.startsWith('param.')) continue;

    if (detectedKeys.has(`search.${k}`)) {
      if (!(`search.${k}` in out)) out[`search.${k}`] = v;
    } else if (detectedKeys.has(`params.${k}`)) {
      if (!(`params.${k}` in out)) out[`params.${k}`] = v;
    } else if (detectedKeys.has(k)) {
      if (!(k in out)) out[k] = v;
    }
  }
  return out;
}
