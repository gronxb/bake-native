import type {
  BakeCssProbeResult,
  ChromiumDiffAudit,
  ChromiumXfailEntry,
  CssDiffCase,
  CssDiffDomNode,
  CssDiffOutcome,
  PropertyDiff,
} from './types.ts';

interface ParsedRgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const RGBA_RE = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/;
const COLOR_SRGB_RE = /^color\(srgb\s+([+-]?[0-9.]+)\s+([+-]?[0-9.]+)\s+([+-]?[0-9.]+)(?:\s*\/\s*([+-]?[0-9.]+))?\)$/;
const OKLCH_RE = /^oklch\(\s*([+-]?[0-9.]+)\s+([+-]?[0-9.]+)\s+([+-]?[0-9.]+)(?:\s*\/\s*([+-]?[0-9.]+))?\s*\)$/;
const OKLAB_RE = /^oklab\(\s*([+-]?[0-9.]+)\s+([+-]?[0-9.]+)\s+([+-]?[0-9.]+)(?:\s*\/\s*([+-]?[0-9.]+))?\s*\)$/;
const PX_RE = /^(-?[0-9]+(?:\.[0-9]+)?)px$/;
const NUM_RE = /^-?[0-9]+(?:\.[0-9]+)?$/;

function linearToSrgb(c: number): number {
  return Math.abs(c) <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * Math.abs(c) ** (1 / 2.4) - 0.055);
}

function oklabToRgba(l: number, oa: number, ob: number, a: number): ParsedRgba {
  const l_ = l + 0.3963377774 * oa + 0.2158037573 * ob;
  const m_ = l - 0.1055613458 * oa - 0.0638541728 * ob;
  const s_ = l - 0.0894841775 * oa - 1.291485548 * ob;
  const ll = l_ ** 3;
  const mm = m_ ** 3;
  const ss = s_ ** 3;
  const r = linearToSrgb(4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss);
  const g = linearToSrgb(-1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss);
  const b = linearToSrgb(-0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss);
  return {
    r: Math.max(0, Math.min(1, r)) * 255,
    g: Math.max(0, Math.min(1, g)) * 255,
    b: Math.max(0, Math.min(1, b)) * 255,
    a,
  };
}

function oklchToRgba(l: number, c: number, hDeg: number, a: number): ParsedRgba {
  const rad = (hDeg * Math.PI) / 180;
  return oklabToRgba(l, c * Math.cos(rad), c * Math.sin(rad), a);
}

export function parseCssRgba(value: string): ParsedRgba | null {
  const s = value.trim();
  const m = RGBA_RE.exec(s);
  if (m) {
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] === undefined ? 1 : Number(m[4]),
    };
  }
  const srgb = COLOR_SRGB_RE.exec(s);
  if (srgb) {
    return {
      r: Math.max(0, Math.min(1, Number(srgb[1]))) * 255,
      g: Math.max(0, Math.min(1, Number(srgb[2]))) * 255,
      b: Math.max(0, Math.min(1, Number(srgb[3]))) * 255,
      a: srgb[4] === undefined ? 1 : Number(srgb[4]),
    };
  }
  const ok = OKLCH_RE.exec(s);
  if (ok) {
    return oklchToRgba(Number(ok[1]), Number(ok[2]), Number(ok[3]), ok[4] === undefined ? 1 : Number(ok[4]));
  }
  const oklab = OKLAB_RE.exec(s);
  if (oklab) {
    return oklabToRgba(Number(oklab[1]), Number(oklab[2]), Number(oklab[3]), oklab[4] === undefined ? 1 : Number(oklab[4]));
  }
  return null;
}

/**
 * Compares one resolved CSS property value from Chromium `getComputedStyle` against `bake-css`.
 * Allows 1/255 channel rounding on sRGB colors and 0.05px float rounding on lengths; exact match otherwise.
 */
export function cssValuesMatch(property: string, chromiumRaw: string, bakeCssRaw: string): boolean {
  const chromium = chromiumRaw.trim();
  const bakeCss = bakeCssRaw.trim();
  if (chromium === bakeCss) return true;

  const cCol = parseCssRgba(chromium);
  const bCol = parseCssRgba(bakeCss);
  if (cCol && bCol) {
    if (Math.abs(cCol.a) < 1e-4 && Math.abs(bCol.a) < 1e-4) return true;
    return (
      Math.abs(cCol.r - bCol.r) <= 1 &&
      Math.abs(cCol.g - bCol.g) <= 1 &&
      Math.abs(cCol.b - bCol.b) <= 1 &&
      Math.abs(cCol.a - bCol.a) <= 0.005
    );
  }

  const cPx = PX_RE.exec(chromium);
  const bPx = PX_RE.exec(bakeCss);
  if (cPx && bPx) {
    return Math.abs(Number(cPx[1]) - Number(bPx[1])) <= 0.05;
  }

  if (property === 'opacity' && NUM_RE.test(chromium) && NUM_RE.test(bakeCss)) {
    return Math.abs(Number(chromium) - Number(bakeCss)) <= 0.002;
  }

  return false;
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function toKebab(name: string): string {
  if (name.startsWith('--') || name.includes('-')) return name;
  return name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

/** Renders a `CssDiffDomNode` tree into deterministic HTML with `data-bake-key` markers. */
export function renderDomTreeToHtml(node: CssDiffDomNode): string {
  const attrs: string[] = [];
  if (node.id) attrs.push(`id="${escapeAttr(node.id)}"`);
  if (node.classes && node.classes.length > 0) attrs.push(`class="${escapeAttr(node.classes.join(' '))}"`);
  if (node.key) attrs.push(`data-bake-key="${escapeAttr(node.key)}"`);
  if (node.attrs) {
    for (const [k, v] of Object.entries(node.attrs)) {
      attrs.push(`${k}="${escapeAttr(v)}"`);
    }
  }
  if (node.style) {
    const cssText = Object.entries(node.style)
      .map(([k, v]) => `${toKebab(k)}: ${v}`)
      .join('; ');
    if (cssText) attrs.push(`style="${escapeAttr(cssText)}"`);
  }
  const open = attrs.length > 0 ? `<${node.tag} ${attrs.join(' ')}>` : `<${node.tag}>`;
  const inner = escapeAttr(node.text ?? '') + (node.children ?? []).map(renderDomTreeToHtml).join('');
  return `${open}${inner}</${node.tag}>`;
}

/** Compares a single case's Chromium computed map against `bake-css`'s probe output. */
export function compareCase(
  testCase: CssDiffCase,
  chromiumComputed: Record<string, string>,
  bakeResult: BakeCssProbeResult,
): CssDiffOutcome {
  const diffs: PropertyDiff[] = [];
  for (const prop of testCase.properties) {
    const chromium = chromiumComputed[prop] ?? '';
    const bakeCss = bakeResult.computed[prop] ?? '';
    if (!cssValuesMatch(prop, chromium, bakeCss)) {
      diffs.push({ property: prop, chromium, bakeCss });
    }
  }

  let profileError: string | undefined;
  if (testCase.expectInProfile === true && bakeResult.lintDiagnostics.length > 0) {
    const ids = bakeResult.lintDiagnostics.map((d) => d.id).join(', ');
    profileError = `expected in-profile CSS, but bake-css-lint rejected: [${ids}]`;
  }

  return {
    id: testCase.id,
    category: testCase.category,
    passed: diffs.length === 0 && !profileError,
    lintDiagnostics: bakeResult.lintDiagnostics,
    diffs,
    profileError,
  };
}

export function parseChromiumXfailManifest(raw: unknown): ChromiumXfailEntry[] {
  if (!raw || typeof raw !== 'object') throw new TypeError('chromium xfail manifest must be an object');
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 1) throw new TypeError(`unsupported manifest format: ${String(obj.format)}`);
  if (!Array.isArray(obj.entries)) throw new TypeError('manifest entries must be an array');
  const seen = new Set<string>();
  const out: ChromiumXfailEntry[] = [];
  for (let i = 0; i < obj.entries.length; i++) {
    const item = obj.entries[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') throw new TypeError(`entry #${i} must be an object`);
    for (const k of ['id', 'phase', 'reason'] as const) {
      if (typeof item[k] !== 'string' || item[k].trim() === '') {
        throw new TypeError(`entry #${i} missing non-empty "${k}"`);
      }
    }
    const id = (item.id as string).trim();
    if (seen.has(id)) throw new TypeError(`duplicate chromium xfail id "${id}"`);
    seen.add(id);
    out.push({ id, phase: (item.phase as string).trim(), reason: (item.reason as string).trim() });
  }
  return out;
}

export function auditChromiumDiff(
  outcomes: readonly CssDiffOutcome[],
  xfails: readonly ChromiumXfailEntry[],
): ChromiumDiffAudit {
  const xfailById = new Map(xfails.map((x) => [x.id, x]));
  const seen = new Set<string>();
  let passed = 0;
  let expectedFailures = 0;
  const unexpectedFailures: CssDiffOutcome[] = [];
  const staleXfails: ChromiumXfailEntry[] = [];

  for (const outcome of outcomes) {
    seen.add(outcome.id);
    const xf = xfailById.get(outcome.id);
    if (outcome.passed) {
      passed++;
      if (xf) staleXfails.push(xf);
    } else if (xf) {
      expectedFailures++;
    } else {
      unexpectedFailures.push(outcome);
    }
  }

  const missingXfails = xfails.filter((x) => !seen.has(x.id));
  return {
    ok: unexpectedFailures.length === 0 && staleXfails.length === 0 && missingXfails.length === 0,
    total: outcomes.length,
    passed,
    expectedFailures,
    unexpectedFailures,
    staleXfails,
    missingXfails,
  };
}
