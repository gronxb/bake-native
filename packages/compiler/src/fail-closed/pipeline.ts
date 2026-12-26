// Unified Fail-Closed Diagnostic Pipeline (modeled on react-doctor's build-diagnostic-pipeline).
// Normalizes findings from every pass (globals, partial members, DOM handles, markup, events,
// CSS, Intl, imports, workers, modules, UI, first-screen), tracks `bake-allow` suppressions,
// renders crisp code frames with carets, and produces grouped CLI and JSON summaries.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { allowed } from './escape-hatch.ts';
import { FAIL_CLOSED_CATEGORIES, lookupFailClosedRule, type FailClosedCategory } from './rules.ts';

export interface RawFailClosedFinding {
  file: string;
  line: number;
  column: number;
  id?: string;
  subject?: string;
  message: string;
  firstCommit?: boolean;
  severity?: 'error' | 'warning';
  /** Where a global is read, when the finding stands at a use in another place. A comment there allows it too. */
  readAt?: { file: string; line: number };
  [key: string]: any;
}

export interface FailClosedDiagnostic {
  rule: string;
  category: FailClosedCategory;
  severity: 'error' | 'warning';
  file: string;
  line: number;
  column: number;
  subject?: string;
  message: string;
  fix?: string;
  docs: string;
  firstCommit?: boolean;
}

export interface SuppressedDiagnostic {
  rule: string;
  category: FailClosedCategory;
  file: string;
  line: number;
  subject?: string;
}

export interface DiagnosticPipelineResult {
  ok: boolean;
  target: string;
  diagnostics: FailClosedDiagnostic[];
  suppressed: SuppressedDiagnostic[];
  byCategory: Record<string, number>;
  byRule: Record<string, number>;
  filesAffected: number;
}

function extractFixFromMessage(message: string): string | undefined {
  const m = /\bInstead:\s*([\s\S]+?)(?:\s*\([a-z0-9-]+\)\.?$|$)/i.exec(message);
  return m?.[1]?.trim();
}

/**
 * Normalize, deduplicate, filter `bake-allow` escape hatches (recording every suppression),
 * and categorize raw fail-closed findings into a structured `DiagnosticPipelineResult`.
 */
export function runDiagnosticPipeline(
  rawFindings: RawFailClosedFinding[],
  opts: {
    root: string;
    target: string;
    readFile?: (absPath: string) => string;
  },
): DiagnosticPipelineResult {
  const read = opts.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
  const texts = new Map<string, string>();
  const textOf = (file: string): string => {
    if (!texts.has(file)) {
      let t = '';
      try {
        t = read(resolve(opts.root, file));
      } catch {}
      texts.set(file, t);
    }
    return texts.get(file)!;
  };

  const diagnostics: FailClosedDiagnostic[] = [];
  const suppressed: SuppressedDiagnostic[] = [];
  const seen = new Set<string>();
  const staticSubjects = new Set<string>();

  const toDiagnostic = (d: RawFailClosedFinding): FailClosedDiagnostic => {
    const spec = lookupFailClosedRule(d.id);
    const rule = d.id ?? spec.id;
    return {
      rule,
      category: spec.category,
      severity: d.severity ?? spec.severity,
      file: d.file,
      line: Math.max(1, d.line || 1),
      column: Math.max(1, d.column || 1),
      ...(d.subject !== undefined ? { subject: d.subject } : {}),
      message: d.message,
      fix: extractFixFromMessage(d.message) ?? spec.fix,
      docs: spec.docs,
      ...(d.firstCommit ? { firstCommit: true } : {}),
    };
  };

  // Pass 1: static findings
  for (const d of rawFindings) {
    if (d.firstCommit) continue;
    staticSubjects.add(`${d.id}:${d.subject}`.toLowerCase());
    if (d.id && [d, d.readAt].some((at) => at && allowed(textOf(at.file), at.line, d.id!))) {
      const spec = lookupFailClosedRule(d.id);
      suppressed.push({
        rule: d.id,
        category: spec.category,
        file: d.file,
        line: d.line,
        ...(d.subject !== undefined ? { subject: d.subject } : {}),
      });
      continue;
    }
    const k = `${d.file}:${d.line}:${d.id}:${d.message}`;
    if (seen.has(k)) continue;
    seen.add(k);
    diagnostics.push(toDiagnostic(d));
  }

  // Pass 2: live first-commit findings not already covered statically
  for (const d of rawFindings) {
    if (!d.firstCommit || staticSubjects.has(`${d.id}:${d.subject}`.toLowerCase())) continue;
    const k = `${d.id}:${d.subject}`;
    if (seen.has(k)) continue;
    seen.add(k);
    diagnostics.push(toDiagnostic(d));
  }

  diagnostics.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.rule.localeCompare(b.rule),
  );

  const byCategory: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  const files = new Set<string>();
  let errorCount = 0;

  for (const d of diagnostics) {
    files.add(d.file);
    byCategory[d.category] = (byCategory[d.category] ?? 0) + 1;
    byRule[d.rule] = (byRule[d.rule] ?? 0) + 1;
    if (d.severity === 'error') errorCount++;
  }

  return {
    ok: errorCount === 0,
    target: opts.target,
    diagnostics,
    suppressed,
    byCategory,
    byRule,
    filesAffected: files.size,
  };
}

/** Render a compact 1-line + caret code frame for a diagnostic position. */
export function formatCodeFrame(sourceText: string, line: number, column: number, subject?: string): string | null {
  if (!sourceText || line < 1) return null;
  const lines = sourceText.split(/\r?\n/);
  const codeLine = lines[line - 1];
  if (codeLine === undefined) return null;
  const trimmedRight = codeLine.replace(/\s+$/, '');
  if (!trimmedRight.trim()) return null;
  const col = Math.max(1, Math.min(column, trimmedRight.length + 1));
  const rest = trimmedRight.slice(col - 1);
  const subjectToken = subject?.split(/[.:]/).at(-1);
  const width = Math.max(
    1,
    subjectToken && rest.startsWith(subjectToken) ? subjectToken.length : (/^[\w$.-]+/.exec(rest)?.[0].length ?? 1),
  );
  const gutter = `${String(line).padStart(4)} | `;
  const caret = ' '.repeat(gutter.length - 2) + '| ' + ' '.repeat(col - 1) + '^'.repeat(width);
  return `${gutter}${trimmedRight}\n${caret}`;
}

/**
 * Format a `react-doctor`-style diagnostic summary for terminal output:
 * category breakdown, grouped file findings with rule IDs & optional code frames,
 * and suppression audit counts.
 */
export function formatDiagnosticSummary(
  result: DiagnosticPipelineResult,
  opts: {
    root?: string;
    codeFrames?: boolean;
    readFile?: (absPath: string) => string;
  } = {},
): string {
  const lines: string[] = [];
  const total = result.diagnostics.length;
  if (total === 0) {
    lines.push(`✓ [${result.target}] Fail-closed check passed (0 issues)`);
    if (result.suppressed.length) {
      lines.push(`  note: ${result.suppressed.length} finding(s) suppressed via bake-allow`);
    }
    return lines.join('\n');
  }

  const read = opts.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
  const fileCache = new Map<string, string>();
  const getSource = (file: string): string => {
    if (!opts.root) return '';
    if (!fileCache.has(file)) {
      let t = '';
      try {
        t = read(resolve(opts.root, file));
      } catch {}
      fileCache.set(file, t);
    }
    return fileCache.get(file)!;
  };

  const catOrder = Object.entries(result.byCategory).sort(
    ([a], [b]) =>
      (FAIL_CLOSED_CATEGORIES[a as FailClosedCategory]?.order ?? 99) -
      (FAIL_CLOSED_CATEGORIES[b as FailClosedCategory]?.order ?? 99),
  );
  const breakdown = catOrder
    .map(([cat, n]) => `${FAIL_CLOSED_CATEGORIES[cat as FailClosedCategory]?.label ?? cat}: ${n}`)
    .join(' · ');

  lines.push(
    `✗ [${result.target}] ${total} fail-closed ${total === 1 ? 'error' : 'errors'} across ${result.filesAffected} ${result.filesAffected === 1 ? 'file' : 'files'} (${breakdown})`,
  );

  // Group findings by file
  const byFile = new Map<string, FailClosedDiagnostic[]>();
  for (const d of result.diagnostics) {
    const list = byFile.get(d.file) ?? [];
    list.push(d);
    byFile.set(d.file, list);
  }

  for (const [file, items] of byFile) {
    lines.push('');
    lines.push(`  ${file} (${items.length})`);
    const source = opts.codeFrames ? getSource(file) : '';
    for (const d of items) {
      const icon = d.severity === 'warning' ? '!' : '✗';
      lines.push(`    ${icon} ${d.line}:${d.column}  [${d.rule}]  ${d.message}`);
      if (opts.codeFrames && source) {
        const frame = formatCodeFrame(source, d.line, d.column, d.subject);
        if (frame) {
          for (const fl of frame.split('\n')) lines.push(`      ${fl}`);
        }
      }
    }
  }

  if (result.suppressed.length) {
    lines.push('');
    lines.push(
      `  Suppressed via bake-allow: ${result.suppressed.length} (${result.suppressed.map((s) => `${s.file}:${s.line} ${s.rule}`).join(', ')})`,
    );
  }

  return lines.join('\n');
}
