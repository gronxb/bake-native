// Fail-closed rule lookup and CLI/JSON formatting (`--list-rules`, `--explain`).
// Rule catalog data lives in `./rules-catalog.ts`.
import {
  FAIL_CLOSED_CATEGORIES,
  FAIL_CLOSED_RULES,
  type FailClosedCategory,
  type FailClosedRuleSpec,
} from './rules-catalog.ts';

export { FAIL_CLOSED_CATEGORIES, FAIL_CLOSED_RULES, type FailClosedCategory, type FailClosedRuleSpec };

const SUPPORT_DOCS = '/docs/reference/support';

const EXACT_RULES = new Map<string, FailClosedRuleSpec>(
  FAIL_CLOSED_RULES.filter((r) => !r.prefix).map((r) => [r.id, r]),
);

const PREFIX_RULES = FAIL_CLOSED_RULES.filter((r) => Boolean(r.prefix)).sort(
  (a, b) => b.prefix!.length - a.prefix!.length,
);

const FALLBACK_RULE: FailClosedRuleSpec = {
  id: 'fail-closed',
  category: 'markup',
  severity: 'error',
  summary: 'Fail-closed compatibility check',
  why: 'This input is not supported on native targets.',
  fix: 'See the support list for supported alternatives.',
  docs: SUPPORT_DOCS,
};

/** Resolve any finding rule ID (exact or parameterized like `global-window` or `css-filter-function`). */
export function lookupFailClosedRule(ruleId: string | undefined): FailClosedRuleSpec {
  if (!ruleId) return FALLBACK_RULE;
  const exact = EXACT_RULES.get(ruleId);
  if (exact) return exact;
  for (const r of PREFIX_RULES) {
    if (ruleId.startsWith(r.prefix!)) return r;
  }
  return FALLBACK_RULE;
}

/** Format the full fail-closed rule catalog grouped by category (for `bake check --list-rules`). */
export function formatRuleCatalog(opts: { category?: string; json?: boolean } = {}): string {
  const filtered = opts.category ? FAIL_CLOSED_RULES.filter((r) => r.category === opts.category) : FAIL_CLOSED_RULES;

  if (opts.json) {
    return JSON.stringify(
      {
        categories: FAIL_CLOSED_CATEGORIES,
        rules: filtered.map(({ allowlist, ...rest }) => ({
          ...rest,
          ...(allowlist ? { allowlist: allowlist() } : {}),
        })),
      },
      null,
      2,
    );
  }

  const byCat = new Map<FailClosedCategory, FailClosedRuleSpec[]>();
  for (const r of filtered) {
    const list = byCat.get(r.category) ?? [];
    list.push(r);
    byCat.set(r.category, list);
  }
  const ordered = [...byCat.entries()].sort(
    ([a], [b]) => FAIL_CLOSED_CATEGORIES[a].order - FAIL_CLOSED_CATEGORIES[b].order,
  );
  const lines: string[] = [
    `BakeNative Fail-Closed Rules (${filtered.length} rules across ${ordered.length} categories)`,
    'Everything not explicitly supported fails closed at build time.',
    '',
  ];
  for (const [cat, rules] of ordered) {
    lines.push(`${FAIL_CLOSED_CATEGORIES[cat].label} [${cat}] (${rules.length})`);
    for (const r of rules) {
      const badge = r.severity === 'warning' ? 'warn ' : 'error';
      lines.push(`  ${badge}  ${r.id.padEnd(32)} ${r.summary}`);
    }
    lines.push('');
  }
  lines.push('Run `bake check --explain <rule-id>` for details and supported allow-lists.');
  return lines.join('\n');
}

/** Format detailed documentation for a single rule ID (for `bake check --explain <rule-id>`). */
export function formatRuleExplanation(ruleId: string, opts: { json?: boolean } = {}): string {
  const rule = lookupFailClosedRule(ruleId);
  const allowlist = rule.allowlist ? rule.allowlist() : undefined;
  if (opts.json) {
    const { allowlist: _fn, ...rest } = rule;
    return JSON.stringify({ query: ruleId, ...rest, ...(allowlist ? { allowlist } : {}) }, null, 2);
  }
  const lines = [
    `Rule:     ${ruleId}${rule.id !== ruleId ? ` (matches ${rule.id})` : ''}`,
    `Category: ${FAIL_CLOSED_CATEGORIES[rule.category].label} [${rule.category}]`,
    `Severity: ${rule.severity}`,
    `Summary:  ${rule.summary}`,
    '',
    `Why:      ${rule.why}`,
    `Fix:      ${rule.fix}`,
    `Docs:     ${rule.docs}`,
  ];
  if (allowlist?.length) {
    lines.push('', `Allowed (${allowlist.length}):`, `  ${allowlist.join(', ')}`);
  }
  return lines.join('\n');
}
