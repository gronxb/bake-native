import type { AuditReport, GlobalAuditRow, MemberAuditRow, WebDomain } from './types.ts';

function groupByDomain(names: string[], rowsByName: Map<string, GlobalAuditRow>): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const name of names) {
    const domain = rowsByName.get(name)?.domain ?? 'other';
    (grouped[domain] ??= []).push(name);
  }
  return grouped;
}

function diffLists(rnList: string[], bakeList: string[]) {
  const rnSet = new Set(rnList);
  const bakeSet = new Set(bakeList);
  return {
    both: rnList.filter((x) => bakeSet.has(x)).sort(),
    onlyRn: rnList.filter((x) => !bakeSet.has(x)).sort(),
    onlyBake: bakeList.filter((x) => !rnSet.has(x)).sort(),
  };
}

function membersByObject(rows: MemberAuditRow[], side: 'rn' | 'bake'): Record<string, string[]> {
  const out: Record<string, string[]> = { console: [], performance: [], Intl: [], crypto: [] };
  for (const m of rows) {
    const present = side === 'rn' ? m.inRn : m.inBake;
    if (present) {
      (out[m.object] ??= []).push(m.member);
    }
  }
  for (const key of Object.keys(out)) out[key].sort();
  return out;
}

/**
 * Produces the structured JSON support list:
 * - `rn`: RN이 지원하는 표준 글로벌/멤버 (RN/Metro/Hermes 내부 제외)
 * - `bakeNative`: BakeNative가 지원하는 표준 글로벌/멤버 (BakeNative/Hermes 내부 제외)
 * - `comparison`: RN vs BakeNative 1:1 교집합/차집합
 * - `checklist`: 계속 채워나갈 수 있는 planned / unclassified / wontfix / drifts
 */
export function buildSupportListJsonObject(report: AuditReport) {
  const allRowsByName = new Map<string, GlobalAuditRow>([
    ...report.ecmascriptRows.map((r) => [r.name, r] as const),
    ...report.webRows.map((r) => [r.name, r] as const),
  ]);

  const rnEs = report.rnClassified?.ecmascript ?? [];
  const rnWeb = report.rnClassified?.webStandard ?? [];
  const rnMembers = membersByObject(report.memberRows, 'rn');

  const bakeEs = report.bakeClassified.ecmascript;
  const bakeWebOfficialRows = report.webRows.filter((r) => r.inBake && r.bakeLayer !== 'canvas-only');
  const bakeWebOfficial = bakeWebOfficialRows.map((r) => r.name).sort();
  const bakeWebCanvasOnly = report.webRows
    .filter((r) => r.inBake && r.bakeLayer === 'canvas-only')
    .map((r) => r.name)
    .sort();
  const bakeMembers = membersByObject(report.memberRows, 'bake');

  const implementations: Record<
    string,
    { provider: string; specCoverage: string; sources: string[]; specNotes: string | null }
  > = {};
  for (const r of [...report.ecmascriptRows, ...report.webRows]
    .filter(
      (row) =>
        row.inBake &&
        row.bakeLayer !== 'canvas-only' &&
        (row.bakeProvider !== 'hermes' || row.specCoverage !== 'engine'),
    )
    .sort((a, b) => a.name.localeCompare(b.name))) {
    implementations[r.name] = {
      provider: r.bakeProvider,
      specCoverage: r.specCoverage,
      sources: r.implementationSources,
      specNotes: r.specNotes,
    };
  }

  const priorityRank = (p: string | null) => (p === 'p0' ? 0 : p === 'p1' ? 1 : p === 'p2' ? 2 : 3);
  const allStandardRows = [...report.ecmascriptRows, ...report.webRows];

  const plannedGlobals = allStandardRows
    .filter((r) => r.decision === 'planned')
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.name.localeCompare(b.name))
    .map((r) => ({
      api: r.name,
      category: r.category,
      domain: r.domain,
      priority: r.priority,
      inRn: r.inRn,
      inBake: r.inBake,
      readyToGraduate: r.readyToGraduate,
      note: r.note,
    }));

  const plannedMembers = report.memberRows
    .filter((m) => m.decision === 'planned')
    .sort(
      (a, b) =>
        priorityRank(a.priority) - priorityRank(b.priority) ||
        `${a.object}.${a.member}`.localeCompare(`${b.object}.${b.member}`),
    )
    .map((m) => ({
      api: `${m.object}.${m.member}`,
      object: m.object,
      member: m.member,
      priority: m.priority,
      inRn: m.inRn,
      inBake: m.inBake,
      readyToGraduate: m.readyToGraduate,
      note: m.note,
    }));

  const unclassifiedGlobals = allStandardRows
    .filter((r) => r.decision === 'unclassified')
    .map((r) => ({
      api: r.name,
      category: r.category,
      domain: r.domain,
      inRn: r.inRn,
      inBake: r.inBake,
    }));

  const unclassifiedMembers = report.memberRows
    .filter((m) => m.decision === 'unclassified')
    .map((m) => ({
      api: `${m.object}.${m.member}`,
      object: m.object,
      member: m.member,
      inRn: m.inRn,
      inBake: m.inBake,
    }));

  const wontfixGlobals = allStandardRows
    .filter((r) => r.decision === 'wontfix')
    .map((r) => ({
      api: r.name,
      category: r.category,
      domain: r.domain,
      inRn: r.inRn,
      note: r.note,
      instead: r.instead,
    }));

  const memberComparison: Record<string, { both: string[]; onlyRn: string[]; onlyBake: string[] }> = {};
  for (const obj of ['console', 'performance', 'Intl', 'crypto'] as const) {
    memberComparison[obj] = diffLists(rnMembers[obj] ?? [], bakeMembers[obj] ?? []);
  }

  return {
    $comment:
      'Generated by `pnpm globals:audit` (node tools/globals-audit.ts). Edit tools/globals-audit/decisions.json to triage planned/wontfix items, then re-run.',
    format: 1,
    generatedAt: report.generatedAt,
    summary: report.summary,
    rn: report.rnMeta
      ? {
          version: report.rnMeta.rnVersion,
          platform: report.rnMeta.platform,
          capturedAt: report.rnMeta.capturedAt,
          hermesVersion: report.rnMeta.hermesVersion,
          ecmascript: rnEs,
          webStandard: rnWeb,
          webStandardByDomain: groupByDomain(rnWeb, allRowsByName),
          members: rnMembers,
          excluded: {
            engineInternal: report.rnClassified?.engineInternal ?? [],
            frameworkInternal: report.rnClassified?.frameworkInternal ?? [],
          },
        }
      : null,
    bakeNative: {
      platform: report.bakeMeta.platform,
      capturedAt: report.bakeMeta.capturedAt,
      hermesVersion: report.bakeMeta.hermesVersion,
      ecmascript: bakeEs,
      webStandard: bakeWebOfficial,
      webStandardByDomain: groupByDomain(bakeWebOfficial, allRowsByName),
      webStandardByLayer: {
        bare: report.webRows.filter((r) => r.bakeLayer === 'bare').map((r) => r.name),
        minimal: report.webRows.filter((r) => r.bakeLayer === 'minimal').map((r) => r.name),
        onDemand: report.webRows.filter((r) => r.bakeLayer === 'on-demand').map((r) => r.name),
        canvasOnly: bakeWebCanvasOnly,
      },
      webStandardByProvider: {
        hermes: bakeWebOfficialRows.filter((r) => r.bakeProvider === 'hermes').map((r) => r.name),
        bakeJsi: bakeWebOfficialRows.filter((r) => r.bakeProvider === 'bake-jsi').map((r) => r.name),
        bakeJsiAndJs: bakeWebOfficialRows.filter((r) => r.bakeProvider === 'bake-jsi+js').map((r) => r.name),
        bakeJs: bakeWebOfficialRows.filter((r) => r.bakeProvider === 'bake-js').map((r) => r.name),
        unverified: bakeWebOfficialRows.filter((r) => r.specCoverage === 'unverified').map((r) => r.name),
      },
      implementations,
      compileTimeRewrites: report.compileTimeRewrites,
      members: bakeMembers,
      excluded: {
        engineInternal: report.bakeClassified.engineInternal,
        frameworkInternal: report.bakeClassified.frameworkInternal,
      },
    },
    comparison: {
      ecmascript: diffLists(rnEs, bakeEs),
      webStandard: diffLists(rnWeb, bakeWebOfficial),
      members: memberComparison,
    },
    checklist: {
      plannedGlobals,
      plannedMembers,
      unclassifiedGlobals,
      unclassifiedMembers,
      wontfixGlobals,
      drifts: report.drifts,
    },
    surfaceAudit: report.surfaceAudit ?? {
      auditedApiCount: 0,
      untrackedMissingCount: 0,
      unsupportedNowLiveCount: 0,
      apis: [],
    },
  };
}

export function formatSupportListJson(report: AuditReport): string {
  return JSON.stringify(buildSupportListJsonObject(report), null, 2) + '\n';
}

const DOMAIN_LABELS: Record<WebDomain, string> = {
  timers: 'Timers & Scheduling',
  'encoding-url': 'Encoding & URL',
  'network-files': 'Network, Streams & Files',
  events: 'Events',
  'console-performance': 'Console & Performance',
  'error-crypto-worker': 'Error, Crypto & Concurrency',
  'ui-dialogs-viewport': 'UI, Dialogs & Viewport',
  'env-aliases': 'Global Aliases & Env',
  'dom-geometry': 'DOM & Geometry',
  other: 'Other',
};

const DOMAIN_ORDER: WebDomain[] = [
  'timers',
  'encoding-url',
  'network-files',
  'error-crypto-worker',
  'events',
  'console-performance',
  'ui-dialogs-viewport',
  'env-aliases',
  'dom-geometry',
  'other',
];

const esc = (s: string | null | undefined) => (s ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');

function mark(ok: boolean): string {
  return ok ? '✅' : '—';
}

function checkbox(row: Pick<GlobalAuditRow, 'decision' | 'inBake' | 'bakeLayer' | 'readyToGraduate'>): string {
  if (row.readyToGraduate) return '`[↗]` ready';
  if (row.decision === 'supported') return row.inBake ? '`[x]` supported' : '`[!]` missing';
  if (row.decision === 'planned') return '`[ ]` planned';
  if (row.decision === 'wontfix') return '`[-]` wontfix';
  return '`[?]` triage';
}

function memberCheckbox(row: MemberAuditRow): string {
  if (row.readyToGraduate) return '`[↗]` ready';
  if (row.decision === 'supported') return row.inBake ? '`[x]` supported' : '`[!]` missing';
  if (row.decision === 'planned') return '`[ ]` planned';
  if (row.decision === 'wontfix') return '`[-]` wontfix';
  return '`[?]` triage';
}

function mdTable(headers: string[], rows: string[][]): string {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}

export function formatSupportListMarkdown(report: AuditReport): string {
  const s = report.summary;
  const out: string[] = [];

  const customTotal = s.bakeJsiImplemented + s.bakeJsiAndJsImplemented + s.bakeJsImplemented;
  out.push(
    '# BakeNative Global Support List (RN vs BakeNative)',
    '',
    '<!-- Generated by `node tools/globals-audit.ts` (`pnpm globals:audit`). Edit `tools/globals-audit/decisions.json` and re-run `pnpm globals:audit`. -->',
    '',
    '- Machine-readable JSON: `tools/globals-audit/support-list.json`',
    '- Re-probe BakeNative and regenerate outputs: `pnpm globals:audit`',
    '- Refresh React Native baseline on iOS Simulator: `pnpm globals:audit -- --refresh-rn --rn-root RN_DIR --rn-app BUNDLE_ID`',
    '',
    '## Summary',
    '',
    `- **ECMAScript**: **${s.ecmascriptSupported} / ${s.ecmascriptTotal}** (RN ${s.rnEcmascript} / Bake ${s.bakeEcmascript})`,
    `- **Web / JS Standard APIs**: supported **${s.webSupported}** · planned **${s.webPlanned}** · untriaged **${s.webUnclassified}** · wontfix **${s.webWontfix}** *(RN ${s.rnWebStandard} / Bake ${s.bakeWebStandard})*`,
    `- **BakeNative Implementation Provenance**: Hermes built-in **${s.bakeHermesBuiltin}** (incl. partial \`Intl\`) · BakeNative custom **${customTotal}** (\`bake-jsi\` **${s.bakeJsiImplemented}**, \`bake-jsi+js\` **${s.bakeJsiAndJsImplemented}**, \`bake-js\` **${s.bakeJsImplemented}**) · **partial spec coverage: ${s.bakePartialSpec}**`,
    `- **Key Object Members (\`console\`, \`performance\`, \`Intl\`, \`crypto\`)**: supported **${s.memberSupported}** · planned **${s.memberPlanned}** *(total ${s.memberTotal})*`,
    `- **Drifts**: **${s.driftCount}**`,
    '',
  );

  if (report.drifts.length > 0) {
    out.push(
      '## Runtime ↔ Spec Drifts',
      '',
      mdTable(
        ['Kind', 'Target', 'Detail'],
        report.drifts.map((d) => [`\`${d.id}\``, `\`${d.target}\``, esc(d.message)]),
      ),
      '',
    );
  }

  const priorityRank = (p: string | null) => (p === 'p0' ? 0 : p === 'p1' ? 1 : p === 'p2' ? 2 : 3);
  const backlogGlobals = [...report.ecmascriptRows, ...report.webRows]
    .filter((r) => r.decision === 'planned' || r.decision === 'unclassified' || r.readyToGraduate)
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.name.localeCompare(b.name));
  const backlogMembers = report.memberRows
    .filter((m) => m.decision === 'planned' || m.decision === 'unclassified' || m.readyToGraduate)
    .sort(
      (a, b) =>
        priorityRank(a.priority) - priorityRank(b.priority) ||
        `${a.object}.${a.member}`.localeCompare(`${b.object}.${b.member}`),
    );

  if (backlogGlobals.length > 0 || backlogMembers.length > 0) {
    out.push(
      '## Backlog (Planned & Untriaged)',
      '',
      mdTable(
        ['Status', 'Priority', 'API', 'Domain', 'RN', 'Bake', 'Note'],
        [
          ...backlogGlobals.map((r) => [
            checkbox(r),
            r.priority ? `\`${r.priority.toUpperCase()}\`` : '—',
            `\`${r.name}\``,
            r.domain === 'ecmascript' ? 'ECMAScript' : DOMAIN_LABELS[r.domain],
            mark(r.inRn),
            mark(r.inBake),
            esc(r.note),
          ]),
          ...backlogMembers.map((m) => [
            memberCheckbox(m),
            m.priority ? `\`${m.priority.toUpperCase()}\`` : '—',
            `\`${m.object}.${m.member}\``,
            `${m.object} member`,
            mark(m.inRn),
            mark(m.inBake),
            esc(m.note),
          ]),
        ],
      ),
      '',
    );
  }

  const customImplRows = [...report.ecmascriptRows, ...report.webRows]
    .filter(
      (r) => r.inBake && r.bakeLayer !== 'canvas-only' && (r.bakeProvider !== 'hermes' || r.specCoverage !== 'engine'),
    )
    .sort((a, b) => a.bakeProvider.localeCompare(b.bakeProvider) || a.name.localeCompare(b.name));

  if (customImplRows.length > 0) {
    out.push(
      '## BakeNative Custom Implementations & Partial Spec Coverage',
      '',
      'Globals provided by BakeNative JSI (`bake-jsi`), JSI+JS (`bake-jsi+js`), JS runtime (`bake-js`), or partial engine subsets (`Intl`). Being present at runtime (`[x]`) does not imply full WHATWG/W3C spec conformance.',
      '',
      mdTable(
        ['Global', 'Provider', 'Spec', 'Sources', 'Known Scope / Caveats'],
        customImplRows.map((r) => [
          `\`${r.name}\``,
          `\`${r.bakeProvider}\``,
          `\`${r.specCoverage}\``,
          r.implementationSources.map((src) => `\`${src}\``).join(', ') || '—',
          esc(r.specNotes),
        ]),
      ),
      '',
    );
  }

  out.push('## Standard Web / JS Runtime Globals', '');
  for (const domain of DOMAIN_ORDER) {
    const domainRows = report.webRows.filter((r) => r.domain === domain);
    if (domainRows.length === 0) continue;
    out.push(
      `### ${DOMAIN_LABELS[domain]} (${domainRows.length})`,
      '',
      mdTable(
        ['Status', 'Global', 'RN', 'Bake (Provider / Spec)', 'native-support', 'Note / Instead'],
        domainRows.map((r) => [
          checkbox(r),
          `\`${r.name}\``,
          r.inRn ? `✅ \`${r.rnStage}\`` : '—',
          r.inBake ? `✅ \`${r.bakeProvider}\` · \`${r.specCoverage}\`` : '—',
          `\`${r.inNativeSupport}\``,
          esc([r.specNotes ?? r.note, r.instead ? `Instead: ${r.instead}` : null].filter(Boolean).join(' — ')),
        ]),
      ),
      '',
    );
  }

  out.push('## Key Global Object Members', '');
  for (const objName of ['console', 'performance', 'Intl', 'crypto'] as const) {
    const rows = report.memberRows.filter((m) => m.object === objName);
    if (rows.length === 0) continue;
    out.push(
      `### \`${objName}\` (${rows.length})`,
      '',
      mdTable(
        ['Status', 'Member', 'RN', 'Bake', 'native-support', 'Note'],
        rows.map((m) => [
          memberCheckbox(m),
          `\`${objName}.${m.member}\``,
          mark(m.inRn),
          mark(m.inBake),
          `\`${m.inNativeSupport}\``,
          esc(m.note),
        ]),
      ),
      '',
    );
  }

  out.push(
    `## ECMAScript Standard Globals (${report.ecmascriptRows.length})`,
    '',
    mdTable(
      ['Status', 'Global', 'RN', 'Bake', 'native-support', 'Note'],
      report.ecmascriptRows.map((r) => [
        checkbox(r),
        `\`${r.name}\``,
        mark(r.inRn),
        mark(r.inBake),
        `\`${r.inNativeSupport}\``,
        esc(r.note),
      ]),
    ),
    '',
  );

  return out.join('\n');
}

function summarizeCodeList(items: string[], max = 6): string {
  if (items.length === 0) return '—';
  const shown = items.slice(0, max).map((n) => `\`${n}\``);
  if (items.length > max) shown.push(`+${items.length - max}`);
  return shown.join(', ');
}

export interface DesignDocSeenMap {
  E1?: string;
  E2?: string;
  E3?: string;
  E4?: string;
  E5?: string;
  E6?: string;
}

/**
 * Generates the concise one-page engineering doc (`docs/design/globals-support.md`) that passes
 * `node tools/doc-page.ts` while surfacing the live RN vs BakeNative support comparison table,
 * differences, drifts, and the repeatable fill-in workflow.
 *
 * `seen` defaults every proof row to `⏳` so regenerating the doc never fabricates `✅` marks
 * for checks that were not executed.
 */
function summarizeDomainProviders(rows: GlobalAuditRow[]): string {
  const bakeRows = rows.filter((r) => r.inBake && r.bakeLayer !== 'canvas-only');
  if (bakeRows.length === 0) return '0';
  const counts: Array<[string, number]> = [
    ['Hermes', bakeRows.filter((r) => r.bakeProvider === 'hermes').length],
    ['JSI', bakeRows.filter((r) => r.bakeProvider === 'bake-jsi').length],
    ['JSI+JS', bakeRows.filter((r) => r.bakeProvider === 'bake-jsi+js').length],
    ['JS', bakeRows.filter((r) => r.bakeProvider === 'bake-js').length],
  ];
  const parts = counts.filter(([, n]) => n > 0).map(([label, n]) => `${n} ${label}`);
  return `${bakeRows.length} (${parts.join(', ')})`;
}

export function formatDesignDocMarkdown(
  report: AuditReport,
  opts?: { date?: string; seen?: DesignDocSeenMap; testCount?: number },
): string {
  const s = report.summary;
  const date = opts?.date ?? report.bakeMeta.capturedAt.slice(0, 10);
  const seen = opts?.seen ?? {};
  const testCount = opts?.testCount ?? 12;
  const jsonObj = buildSupportListJsonObject(report);

  const rnVer = report.rnMeta?.rnVersion ?? '0.88';
  const bakeWebOfficialCount = jsonObj.bakeNative.webStandard.length;
  const canvasOnlyList = jsonObj.bakeNative.webStandardByLayer.canvasOnly;
  const esDiff = jsonObj.comparison.ecmascript;
  const webDiff = jsonObj.comparison.webStandard;
  const customTotal = s.bakeJsiImplemented + s.bakeJsiAndJsImplemented + s.bakeJsImplemented;

  // Build compact domain-level comparison rows
  const domainComparisonRows: string[][] = [
    [
      'ECMAScript (262/402)',
      String(s.rnEcmascript),
      `${s.bakeEcmascript} (Hermes; Intl partial)`,
      summarizeCodeList(esDiff.onlyRn),
      summarizeCodeList(esDiff.onlyBake),
    ],
  ];

  const domainShortLabels: Record<WebDomain, string> = {
    timers: 'Timers & Scheduling',
    'encoding-url': 'Encoding & URL',
    'network-files': 'Network & Files',
    'error-crypto-worker': 'Error, Crypto & Worker',
    events: 'Events',
    'console-performance': 'Console & Performance',
    'ui-dialogs-viewport': 'Dialogs, Viewport & Style',
    'env-aliases': 'Global Aliases & Env',
    'dom-geometry': 'DOM & Geometry',
    other: 'Other',
  };

  for (const domain of DOMAIN_ORDER) {
    const rows = report.webRows.filter((r) => r.domain === domain);
    if (rows.length === 0) continue;
    const rnInDomain = rows.filter((r) => r.inRn).map((r) => r.name);
    const bakeInDomain = rows.filter((r) => r.inBake && r.bakeLayer !== 'canvas-only').map((r) => r.name);
    const rnSet = new Set(rnInDomain);
    const bakeSet = new Set(bakeInDomain);
    const onlyRn = rnInDomain.filter((n) => !bakeSet.has(n));
    const onlyBake = bakeInDomain.filter((n) => !rnSet.has(n));
    domainComparisonRows.push([
      domainShortLabels[domain],
      String(rnInDomain.length),
      summarizeDomainProviders(rows),
      summarizeCodeList(onlyRn, 5),
      summarizeCodeList(onlyBake, 5),
    ]);
  }

  // Tracked object member comparison rows (console, performance, Intl, crypto)
  const memberComparisonRows: string[][] = (['console', 'performance', 'Intl', 'crypto'] as const).map((obj) => {
    const cmp = jsonObj.comparison.members[obj];
    const rnCount = (jsonObj.rn?.members[obj] ?? []).length;
    const bakeCount = (jsonObj.bakeNative.members[obj] ?? []).length;
    return [
      `\`${obj}\``,
      String(rnCount),
      String(bakeCount),
      summarizeCodeList(cmp.onlyRn, 5),
      summarizeCodeList(cmp.onlyBake, 5),
    ];
  });

  const shownDrifts = report.drifts.slice(0, 3);
  const driftSummary =
    report.drifts.length === 0
      ? 'No drifts between live runtime and `native-support.json`.'
      : shownDrifts.map((d) => `\`${d.target}\` (${d.id})`).join(', ') +
        (report.drifts.length > shownDrifts.length ? `, and ${report.drifts.length - shownDrifts.length} more` : '');

  const plannedGlobalsCount = jsonObj.checklist.plannedGlobals.length;
  const plannedMembersCount = jsonObj.checklist.plannedMembers.length;

  const fullSpecCount = [...report.ecmascriptRows, ...report.webRows].filter(
    (r) => r.inBake && r.bakeLayer !== 'canvas-only' && r.specCoverage === 'full',
  ).length;
  const specSentence =
    fullSpecCount > 0
      ? `Coverage marks ${fullSpecCount} \`full\` and ${s.bakePartialSpec} \`partial\` (including \`Intl\`).`
      : `All custom implementations are marked \`partial\` (${s.bakePartialSpec} total, including \`Intl\`).`;

  const provenanceLine = `BakeNative separates ${s.bakeHermesBuiltin} Hermes built-ins from ${customTotal} custom APIs (${s.bakeJsiImplemented} \`bake-jsi\`, ${s.bakeJsiAndJsImplemented} \`bake-jsi+js\`, ${s.bakeJsImplemented} \`bake-js\`). ${specSentence}`;
  const canvasNote =
    canvasOnlyList.length > 0
      ? `Counts exclude ${canvasOnlyList.length} \`canvas-only\` globals (${canvasOnlyList.map((n) => `\`${n}\``).join(', ')}), kept under \`canvasOnly\` and flagged as drifts.`
      : '';

  const out: string[] = [
    '# Global API Support Matrix (RN vs BakeNative)',
    '',
    `> **TL;DR** \`pnpm globals:audit\` probes live BakeNative Hermes against RN ${rnVer} (\`--refresh-rn\` updates RN). It separates Hermes built-ins (${s.bakeHermesBuiltin}) from custom JSI/JS APIs (${customTotal}: ${fullSpecCount} full, ${s.bakePartialSpec} partial) across RN ${s.rnEcmascript + s.rnWebStandard} vs BakeNative ${s.bakeEcmascript + bakeWebOfficialCount} globals.`,
    '',
    `Status: Accepted · Owner: gronxb · Date: ${date} · Type: reference`,
    '',
    '## Problem',
    '',
    'React Native and BakeNative both run on Hermes, yet their `globalThis` surfaces expose different Web and JS APIs.',
    'Presence on `globalThis` also hides whether an API is a Hermes built-in or a partial BakeNative JSI/JS implementation.',
    'We need a mechanical script that tracks provenance, partial-spec limits, and fillable gaps in sync.',
    '',
    '## Decision',
    '',
    'We run `node tools/globals-audit.ts` (`pnpm globals:audit`) to probe Hermes and regenerate three synced outputs.',
    'Full arrays and per-API `implementations` caveats live in [support-list.json](../../tools/globals-audit/support-list.json) and [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).',
    '',
    '### Standard Global Comparison (Framework Internals Excluded)',
    '',
    mdTable(
      ['Domain', `RN ${rnVer}`, 'BakeNative (Origin)', 'Only in RN (Gap)', 'Only in BakeNative'],
      domainComparisonRows,
    ),
    '',
    provenanceLine,
    ...(canvasNote ? [canvasNote] : []),
    '',
    '### Key Global Object Member Differences',
    '',
    mdTable(['Object', `RN ${rnVer}`, 'BakeNative', 'Only in RN (Gap)', 'Only in BakeNative'], memberComparisonRows),
    '',
    `Detected runtime-to-spec drifts (${s.driftCount}): ${driftSummary}.`,
    `Across standard Web APIs, ${webDiff.both.length} match, ${webDiff.onlyRn.length} exist only in RN, and ${webDiff.onlyBake.length} exist only in BakeNative (${plannedGlobalsCount} globals, ${plannedMembersCount} members planned).`,
    '',
    'Follow these steps to fill items one by one:',
    '',
    '1. Track items in [decisions.json](../../tools/globals-audit/decisions.json) (`--no-probe` for decisions-only edits) and record provider/spec caveats in [implementations.ts](../../tools/globals-audit/implementations.ts).',
    '2. Implement the API in `native/jsi/bake_jsi.cpp` or `packages/core/src/`, register it in `packages/core/src/native-support.json`, and run `pnpm support-list`.',
    '3. After C++ JSI edits, rebuild `bake_gpui_check` (`cargo build --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --bin bake_gpui_check`), then run `pnpm globals:audit` (or `-- --verify` to refresh `Seen` dates).',
    '4. When React Native upgrades, refresh the baseline on iOS Simulator with `pnpm globals:audit -- --refresh-rn --rn-root RN_DIR --rn-app BUNDLE_ID`.',
    '',
    '## Expected result',
    '',
    mdTable(
      ['#', 'Check', 'How', 'Expect', 'Seen'],
      [
        [
          'E1',
          'JSON, checklist, and this doc match current snapshots',
          '`node tools/globals-audit.ts --check`',
          'exit 0, prints `up to date`',
          seen.E1 ?? '⏳',
        ],
        [
          'E2',
          'Classification, provenance, drift, and formatter unit tests pass',
          '`pnpm exec vitest run tools/globals-audit.test.ts`',
          `${testCount} passed, 0 failed`,
          seen.E2 ?? '⏳',
        ],
        [
          'E3',
          'Offline JSON stdout has `rn`, `bakeNative.webStandardByProvider`, and `bakeNative.implementations`',
          '`node tools/globals-audit.ts --no-probe --stdout`',
          `valid JSON with rn.webStandard (${s.rnWebStandard}), bakeNative.webStandard (${bakeWebOfficialCount}), and ${Object.keys(jsonObj.bakeNative.implementations).length} implementation entries`,
          seen.E3 ?? '⏳',
        ],
        [
          'E4',
          'This page passes the one-page doc gate',
          '`node tools/doc-page.ts docs/design/globals-support.md`',
          'exit 0, prints `passes`',
          seen.E4 ?? '⏳',
        ],
        [
          'E5',
          'Live BakeNative Hermes probe succeeds end-to-end',
          '`node tools/globals-audit.ts --stdout`',
          `exit 0, valid JSON with live bakeNative.webStandard (${bakeWebOfficialCount}) and hermesVersion`,
          seen.E5 ?? '⏳',
        ],
        [
          'E6',
          'Strict drift check flags real runtime-to-spec mismatches',
          '`node tools/globals-audit.ts --no-probe --stdout --strict-drift`',
          `exit 1, reports ${s.driftCount} drift(s)`,
          seen.E6 ?? '⏳',
        ],
      ],
    ),
    '',
    '## Not doing',
    '',
    `- Listing all ${s.rnTotal} RN and ${s.bakeTotal} BakeNative keys or full spec caveats inline: keep them in [support-list.json](../../tools/globals-audit/support-list.json) and [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).`,
    '- Treating custom JSI/JS globals as `full` spec conformance without proof: custom implementations default to `partial` until verified.',
    '',
    '## Risks',
    '',
    mdTable(
      ['Risk', 'Signal', 'Response'],
      [
        [
          'Custom JSI/JS global added without spec caveats',
          '`custom-global-missing-spec-metadata` drift (`--strict-drift` exits 1)',
          'Add `provider`, `specCoverage`, `sources`, and `specNotes` in `implementations.ts`',
        ],
        [
          'New global lands without updating `decisions.json`',
          '`checklist.unclassifiedGlobals` / `checklist.unclassifiedMembers` non-empty (`summary.webUnclassified > 0`) or `planned-already-live` drift',
          'Update `decisions.json` and re-run `pnpm globals:audit`',
        ],
        [
          'Runtime and `native-support.json` drift apart',
          'Drifts > 0 (`--strict-drift` exits 1)',
          'Implement missing runtime binding or update `native-support.json`',
        ],
      ],
    ),
    '',
  ];

  return out.join('\n');
}

/** Strips the `Seen` column from Expected result rows so `--check` compares structure and data deterministically. */
export function normalizeDesignDocForCheck(markdown: string): string {
  return markdown.replace(/^(\|\s*E\d+\s*\|[^|\n]*\|[^|\n]*\|[^|\n]*\|)[^|\n]*\|$/gm, '$1 SEEN |');
}
