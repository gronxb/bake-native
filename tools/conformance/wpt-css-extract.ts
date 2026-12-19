import vm from 'node:vm';

export type WptCaseKind = 'valid' | 'invalid' | 'computed';

export interface ExtractedWptCase {
  kind: WptCaseKind;
  property: string;
  value: string;
  expected?: string | string[];
  source: string;
}

export interface UpstreamSpecFixture {
  $comment: string;
  license: 'BSD-3-Clause';
  wptSha: string;
  spec: string;
  counts: {
    total: number;
    valid: number;
    invalid: number;
    computed: number;
  };
  cases: ExtractedWptCase[];
}

const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const SRC_ATTR_RE = /\bsrc\s*=/i;
const TYPE_ATTR_RE = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const JS_SCRIPT_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

/**
 * Extracts inline JavaScript `<script>` blocks from a WPT HTML test file,
 * ignoring external `<script src=...>` tags and non-JavaScript data scripts.
 */
export function extractInlineScripts(html: string): string[] {
  const scripts: string[] = [];
  for (const match of html.matchAll(SCRIPT_TAG_RE)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (SRC_ATTR_RE.test(attrs)) continue;
    const typeMatch = TYPE_ATTR_RE.exec(attrs);
    const scriptType = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    if (!JS_SCRIPT_TYPES.has(scriptType)) continue;
    if (body.trim().length > 0) scripts.push(body);
  }
  return scripts;
}

function normalizeExpected(raw: unknown): string | string[] | undefined {
  if (typeof raw === 'string') return raw;
  if (!Array.isArray(raw)) return undefined;
  const strings = raw.filter((item): item is string => typeof item === 'string');
  if (strings.length === 0) return undefined;
  return strings.length === 1 ? strings[0] : strings;
}

function createNoopProxy(): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get: (_t, prop) => (prop === Symbol.toPrimitive ? () => '' : proxy),
    apply: () => proxy,
  });
  return proxy;
}

/**
 * Extracts WPT CSS `test_valid_value`, `test_invalid_value`, `test_computed_value`,
 * and `test_shorthand_value` assertions from one WPT HTML file, filtered strictly
 * to `supportedProperties` (case-insensitive ASCII property names) and deduplicated
 * by `(kind, property, value)` while preserving first-seen source order.
 */
export function extractWptCssCasesFromHtml(
  html: string,
  sourceFile: string,
  supportedProperties: ReadonlySet<string>,
): ExtractedWptCase[] {
  const allowed = new Set<string>();
  for (const prop of supportedProperties) {
    const normalized = prop.trim().toLowerCase();
    if (normalized.length > 0) allowed.add(normalized);
  }

  const out: ExtractedWptCase[] = [];
  const seen = new Set<string>();

  const record = (kind: WptCaseKind, property: unknown, value: unknown, expected?: unknown) => {
    if (typeof property !== 'string' || typeof value !== 'string') return;
    const prop = property.trim().toLowerCase();
    if (!allowed.has(prop)) return;
    if (value.trim().length === 0) return;
    const key = `${kind}\0${prop}\0${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    const normExpected = kind === 'invalid' ? undefined : normalizeExpected(expected);
    const entry: ExtractedWptCase = { kind, property: prop, value, source: sourceFile };
    if (normExpected !== undefined) entry.expected = normExpected;
    out.push(entry);
  };

  const noop = createNoopProxy();
  const baseGlobals: Record<string, unknown> = {
    test_valid_value: (property: unknown, value: unknown, serialized?: unknown) => {
      record('valid', property, value, serialized);
    },
    test_invalid_value: (property: unknown, value: unknown) => {
      record('invalid', property, value);
    },
    test_computed_value: (property: unknown, value: unknown, computed?: unknown) => {
      record('computed', property, value, computed);
    },
    test_shorthand_value: (property: unknown, value: unknown) => {
      record('valid', property, value);
    },
    test: (fn: unknown) => {
      try {
        (fn as () => void)();
      } catch {
        // Ignore DOM-dependent failures or non-function arguments inside test().
      }
    },
  };
  const sandbox = new Proxy(baseGlobals, {
    get: (target, key) =>
      key in target ? target[key as string] : key in globalThis ? Reflect.get(globalThis, key) : noop,
  });
  baseGlobals.window = sandbox;
  baseGlobals.self = sandbox;
  baseGlobals.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  for (const script of extractInlineScripts(html)) {
    try {
      vm.runInContext(script, context);
    } catch {
      // Keep assertions recorded before any browser-only API failure.
    }
  }

  return out;
}

/** Builds a deterministic, sorted upstream WPT spec fixture JSON payload. */
export function buildSpecFixture(
  spec: string,
  wptSha: string,
  cases: readonly ExtractedWptCase[],
): UpstreamSpecFixture {
  const deduped: ExtractedWptCase[] = [];
  const seen = new Set<string>();
  for (const c of cases) {
    const key = `${c.kind}\0${c.property}\0${c.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }
  deduped.sort((a, b) =>
    a.source !== b.source
      ? a.source.localeCompare(b.source)
      : a.kind !== b.kind
        ? a.kind.localeCompare(b.kind)
        : a.property !== b.property
          ? a.property.localeCompare(b.property)
          : a.value.localeCompare(b.value),
  );
  let valid = 0;
  let invalid = 0;
  let computed = 0;
  for (const c of deduped) {
    if (c.kind === 'valid') valid += 1;
    else if (c.kind === 'invalid') invalid += 1;
    else computed += 1;
  }
  return {
    $comment: `Extracted from upstream web-platform-tests/wpt (css/${spec}/parsing/) at ${wptSha}. Do not hand-edit; regenerate with pnpm conformance:wpt-css:import.`,
    license: 'BSD-3-Clause',
    wptSha,
    spec,
    counts: { total: deduped.length, valid, invalid, computed },
    cases: deduped,
  };
}
