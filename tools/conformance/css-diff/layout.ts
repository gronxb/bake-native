import type { ChromiumXfailEntry, CssDiffDomNode } from './types.ts';

export type LayoutRect = [number, number, number, number];

export interface LayoutDiffCase {
  id: string;
  spec?: string;
  css: string;
  viewport: [number, number];
  tree: CssDiffDomNode;
  expect: Record<string, LayoutRect | null>;
}

export interface LayoutRectDiff {
  key: string;
  chromium: LayoutRect | null;
  bakeCore: LayoutRect | null;
}

export interface LayoutDiffOutcome {
  id: string;
  passed: boolean;
  diffs: LayoutRectDiff[];
}

export interface LayoutDiffAudit {
  ok: boolean;
  total: number;
  passed: number;
  expectedFailures: number;
  unexpectedFailures: LayoutDiffOutcome[];
  staleXfails: ChromiumXfailEntry[];
  missingXfails: ChromiumXfailEntry[];
}

export const LAYOUT_RECT_TOLERANCE_PX = 1.0;

// layout_probe.rs resets Views to block/row/content-box for the standalone WPT fixtures.
// Restore View defaults after that reset, before even zero-specificity fixture rules.
export function layoutStylesheet(target: 'chromium' | 'bake-core', css: string): string {
  const tag = target === 'chromium' ? 'div' : 'bake-container';
  return `html, body { margin: 0; padding: 0; }
:where(${tag}) { display: flex; flex-direction: column; box-sizing: border-box; }
${css}`;
}

/** Compares a Chromium `getBoundingClientRect` tuple against `bake-core` `layout_dump_json`. */
export function layoutRectsMatch(
  chromium: LayoutRect | null,
  bakeCore: LayoutRect | null,
  tolerancePx = LAYOUT_RECT_TOLERANCE_PX,
): boolean {
  if (chromium === null && bakeCore === null) return true;
  if (chromium === null || bakeCore === null) return false;
  return (
    Math.abs(chromium[0] - bakeCore[0]) <= tolerancePx &&
    Math.abs(chromium[1] - bakeCore[1]) <= tolerancePx &&
    Math.abs(chromium[2] - bakeCore[2]) <= tolerancePx &&
    Math.abs(chromium[3] - bakeCore[3]) <= tolerancePx
  );
}

/** Compares every expected node key for one layout fixture between Chromium and `bake-core`. */
export function compareLayoutCase(
  testCase: LayoutDiffCase,
  chromiumRects: Record<string, LayoutRect | null>,
  bakeRects: Record<string, LayoutRect | null>,
  tolerancePx = LAYOUT_RECT_TOLERANCE_PX,
): LayoutDiffOutcome {
  const diffs: LayoutRectDiff[] = [];
  for (const key of Object.keys(testCase.expect)) {
    const chrom = chromiumRects[key] ?? null;
    const bake = bakeRects[key] ?? null;
    if (!layoutRectsMatch(chrom, bake, tolerancePx)) {
      diffs.push({ key, chromium: chrom, bakeCore: bake });
    }
  }
  return { id: testCase.id, passed: diffs.length === 0, diffs };
}

/** Zero-stale audit for Chromium layout differential outcomes. */
export function auditLayoutDiff(
  outcomes: readonly LayoutDiffOutcome[],
  xfails: readonly ChromiumXfailEntry[],
): LayoutDiffAudit {
  const byId = new Map<string, LayoutDiffOutcome>(outcomes.map((o) => [o.id, o]));
  const xfailMap = new Map<string, ChromiumXfailEntry>(xfails.map((x) => [x.id, x]));

  const unexpectedFailures: LayoutDiffOutcome[] = [];
  const staleXfails: ChromiumXfailEntry[] = [];
  const missingXfails: ChromiumXfailEntry[] = [];

  let passed = 0;
  let expectedFailures = 0;

  for (const outcome of outcomes) {
    const xf = xfailMap.get(outcome.id);
    if (outcome.passed) {
      passed++;
      if (xf) staleXfails.push(xf);
    } else if (xf) {
      expectedFailures++;
    } else {
      unexpectedFailures.push(outcome);
    }
  }

  for (const xf of xfails) {
    if (!byId.has(xf.id)) missingXfails.push(xf);
  }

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
