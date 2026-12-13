#!/usr/bin/env node
/**
 * Mechanically renders `benchmarks/results/README.md` and
 * `docs/content/docs/concepts/comparison.mdx` from `benchmarks/results/latest.json`.
 *
 * Every benchmark table is ranked automatically (#1 -> #4) from the structured
 * measurements in `latest.json` so running `pnpm bench:run` (via `e2e`) always
 * refreshes both documents deterministically with only the latest results.
 *
 * Usage:
 *   node benchmarks/render-results.ts            # write README.md + comparison.mdx
 *   node benchmarks/render-results.ts --check    # exit 1 if generated files are stale
 *   node benchmarks/render-results.ts --selftest # run unit assertions on ranking & rendering
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLandingBenchmarks } from '../docs/src/lib/landing-benchmarks-core.ts';
import { NITRO_VERSION } from './nitro-version.ts';
import {
  benchmarkCases,
  comparisonGap,
  isBallCountSustained,
  rankBalls,
  rankBallsCapacity,
  rankCoinList,
  rankColdStart,
  rankFirstInteraction,
  rankResumability,
  recommendedBallsVideoCount,
} from './ranking.ts';

export {
  rankBalls,
  rankBallsCapacity,
  rankCoinList,
  rankColdStart,
  rankFirstInteraction,
  rankResumability,
  recommendedBallsVideoCount,
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
export const LATEST_JSON = resolve(REPO, 'benchmarks/results/latest.json');
export const TRACES_DIR = resolve(REPO, 'benchmarks/results/traces');
export const RESULTS_MD = resolve(REPO, 'benchmarks/results/README.md');
export const COMPARISON_MDX = resolve(REPO, 'docs/content/docs/concepts/comparison.mdx');
export const DOCS_DATA_JSON = resolve(REPO, 'docs/src/data/benchmarks.json');
const PUBLIC_RESULTS = resolve(REPO, 'docs/public/benchmarks');
const PUBLIC_TRACES = resolve(PUBLIC_RESULTS, 'traces');

const fmt = (n, d = 2) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(d) : '—');
const fmtInt = (n) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n)) : '—');
const fmtComma = (n, d = 1) => {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const [whole, frac] = n.toFixed(d).split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac !== undefined ? `${withCommas}.${frac}` : withCommas;
};

function topFourCells(ranked, formatFn) {
  const cells = [];
  for (let i = 0; i < 4; i++) {
    cells.push(ranked[i] ? formatFn(ranked[i]) : '—');
  }
  return cells;
}

function orderedDevices(data) {
  return Object.entries<any>(data.devices ?? {})
    .map(([key, dev]) => ({ key, ...dev }))
    .sort((a, b) => {
      const pa = a.platform === 'ios' ? 0 : 1;
      const pb = b.platform === 'ios' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (a.name ?? a.key).localeCompare(b.name ?? b.key);
    });
}

const displayStackName = (r) => String(r?.name ?? r?.shortName ?? '').replace(/,\s*OTA\s+HBC/g, '');

function shortDeviceLabel(dev) {
  return String(dev.name ?? dev.key).replace(/^Apple\s+|^Samsung\s+/i, '');
}

function isBakeNativeRow(r) {
  return typeof r?.id === 'string' && r.id.startsWith('bakenative-');
}

function isNitroRow(r) {
  return r?.id === 'nitro-ui';
}

function formatGap(gap) {
  if (!gap) return null;
  const formatVal = (v) => (gap.digits === 0 && Math.abs(v) >= 1000 ? fmtComma(v, 0) : fmt(v, gap.digits));
  return `${gap.close ? '**Close** · ' : ''}${gap.metric}: ${formatVal(gap.a)} vs ${formatVal(gap.b)} ${gap.unit}`;
}

function caseTitle({ section }) {
  if (section === 'A') return 'A · 20 Hz CoinList';
  if (section === 'B') return 'B · Bouncing Balls capacity';
  return 'C · Norrow cold start';
}

function formatSustainedBalls(row) {
  if (row.sustainedBalls > 0) {
    return `${fmtComma(row.sustainedBalls, 0)}${row.reachedCeiling === false ? '+' : ''} balls`;
  }
  return `<${fmtComma(row.minTestedBalls ?? 100, 0)} balls`;
}

function renderSummaryTable(data) {
  const rows = benchmarkCases(data).map((result) => {
    const { section, device, ranked } = result;
    const unit = device.platform === 'ios' ? 'MiB' : 'MB';
    const values = (row) => {
      if (section === 'A')
        return `\`${fmt(row.fps)} FPS\`, \`${fmt(row.cpuMsPerSec, 0)} ms/s\`, \`${fmt(row.memEndMb, 1)} ${unit}\``;
      if (section === 'B') {
        const cap = formatSustainedBalls(row);
        const rate = row.stalledJs
          ? 'JS stalled'
          : row.rafPerSec != null
            ? `${row.rafPerSec} rAF/s`
            : `${fmt(row.fps)} FPS`;
        return `\`${cap}\`, \`${rate}\`, \`${fmtComma(row.cpuMsPerSec, 1)} ms/s\`, \`${fmt(row.memEndMb)} ${unit}\``;
      }
      return `\`${fmt(row.firstContentMs)} ms\`, \`${fmt(row.memAtFirstMb)} ${unit}\``;
    };
    return [
      `**${caseTitle(result)} · ${shortDeviceLabel(device)}**`,
      ...topFourCells(ranked, (row) => `**${row.shortName}** (${values(row)})`),
      formatGap(
        comparisonGap(
          section,
          device.platform,
          ranked.find(isBakeNativeRow),
          ranked.find(isNitroRow),
          device.refreshHz,
        ),
      ) ?? '—',
    ];
  });
  return [
    '| Test | #1 | #2 | #3 | #4 | Best Bake Native result vs Nitro UI |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((columns) => `| ${columns.join(' | ')} |`),
  ].join('\n');
}

function renderLaunchTable(device) {
  const rows = rankFirstInteraction(device.E.large20);
  const fastest = Math.min(...rows.map((r) => r.firstSuccessfulInteractionMs));
  const names = {
    'bakenative-octane': 'Octane + QRL',
    'bakenative-react': 'React resumable',
    'nitro-ui': 'Nitro UI',
    'react-native': 'React Native',
  };
  const lines = rows.map((r) => {
    const result = `${fmt(r.firstSuccessfulInteractionMs)} ms`;
    const highlight = r.firstSuccessfulInteractionMs === fastest ? `**${result}**` : result;
    return `| ${names[r.id] ?? r.shortName} | ${fmt(r.firstContentMs)} ms | ${highlight} | ${fmt(r.firstTapLatencyMs)} ms |`;
  });
  return `### ${shortDeviceLabel(device)}

| Build | First Frame | Time to First Interaction | Tap latency |
| --- | ---: | ---: | ---: |
${lines.join('\n')}`;
}

function renderScrollTable(device) {
  const rows = device.A.coinlist20hz;
  const hasShortGaps = rows.some((r) => r.drops16 != null);
  const lines = rows.map((r) => {
    const gaps = hasShortGaps ? ` ${r.drops16 ?? '—'} |` : '';
    return `| ${r.shortName} | ${fmt(r.fps)} |${gaps} ${r.drops25 ?? '—'} |`;
  });
  return `**${shortDeviceLabel(device)} · ${device.refreshHz} Hz**

| Stack | Scroll FPS |${hasShortGaps ? ' >16.7 ms |' : ''} >25 ms |
| --- | ---: |${hasShortGaps ? ' ---: |' : ''} ---: |
${lines.join('\n')}`;
}

function renderStartupTable(cases) {
  const startup = cases
    .filter(({ section }) => section === 'C')
    .flatMap(({ device, ranked }) =>
      ranked.map(
        (row) =>
          `| ${shortDeviceLabel(device)} | ${row.shortName} | ${fmt(row.firstContentMs)} ms | ${row.interactiveMs == null ? 'Not measured' : `${fmt(row.interactiveMs)} ms`} |`,
      ),
    )
    .join('\n');

  return `| Device | Configuration | First visible content | JS ready signal |
| --- | --- | ---: | ---: |
${startup}`;
}

function renderMethodologySection() {
  return [
    '## How to read the results',
    '',
    '- **CoinList.** All four arms render the same 5,000 coins with a 48-point polyline sparkline (`96 × 32`) and 20 Hz live updates. Bake Native uses `BakeRecyclerList` + `bake-chart`, Nitro UI uses its built-in `List` + `BenchChart` on Static Hermes, and React Native uses Fabric + `@legendapp/list` (`LegendList` with `recycleItems`) + `react-native-svg` (`Svg` + `Polyline`). Arms reaching at least `refreshHz - 1` FPS (59 FPS on 60 Hz, 89 FPS on 90 Hz) share the equal-FPS smooth tier and are ranked by lower App CPU, then lower memory, then fewer >25 ms drops.',
    '- **Bouncing Balls.** Bake Native uses `ViewRef.setTransform`, Nitro UI uses `ViewRef.setTranslation` on Static Hermes, and React Native uses Fabric + `react-native-reanimated` (`useFrameCallback` + `useAnimatedStyle` on the UI thread). Capacity is the highest tested ball count where display FPS and animation callbacks per second reach refresh minus 3.5, with at most five gaps over 25 ms at 60 Hz or eight at 90 Hz. When reported, rendered and moving counts must reach 98% and 95% of the target respectively, rounded down. Display FPS can stay high even when motion stalls, so animation callbacks per second (rAF/s) and native rendered/moved ball counts decide validity.',
    '- **Norrow.** Bake Native boots from a pre-baked snapshot before hydrating JS, Nitro UI runs on Static Hermes, and React Native runs on Fabric. First content ends when the populated storefront is visible. The JS ready signal comes from app telemetry, not a test of when a tap works. If an app did not emit that signal, the result is Not measured. The storefronts differ in layout and image count. On both devices, Bake Native shows tabs above the catalog and category icons. Nitro UI and React Native show bottom tabs and category photos.',
    '- **Test conditions.** Mobile results come from release builds on physical devices. The videos are recorded in separate runs. The ball sweep rotates the order of active apps, interleaves their trials and extends cooldowns based on device temperature or `ProcessInfo.thermalState`. A capacity result requires two passing trials out of up to three. The ranking preserves failed majority votes even when the individual metric medians pass.',
    '- **Trace-based measurement.** Every benchmark run produces a canonical Perfetto / Chrome Trace Event JSON file (`process_start` → `native_init` → `snapshot_decode_commit` → `first_content` → `hermes_init` → `boot_eval` → `js_ready` → `first_user_input` → `qrl_chunk_load` → `handler_exec` → `first_interaction_presented`). Summary metrics are derived directly from each trial trace. Each trace explicitly tags its provenance (`native`, `headless`, `telemetry`, or `reconstructed`).',
    '- **Chart ranks.** Co-leaders and tied values are grouped on a single horizontal line so no tied framework appears visually above another. Blue close groups mark gaps of up to 1.0 FPS on CoinList, 2 animation callbacks per second, 5% for CPU, memory, or APK size, and 10% up to 10 ms for first content. These are display thresholds, not statistical ties.',
  ].join('\n');
}

function renderCoinListDeviceSection(dev, includeRaw) {
  return dev.platform === 'ios'
    ? renderIosCoinListSection(dev, includeRaw)
    : renderGalaxyCoinListSection(dev, includeRaw);
}

function renderIosCoinListSection(ios, includeRaw) {
  const ranked = rankCoinList(ios.A.coinlist20hz, ios.refreshHz);
  const lines = [
    `#### ${ios.name} (\`${ios.model}\`, ${ios.refreshHz} Hz, ${ios.os})`,
    '',
    '5,000 coins (`64 pt` rows), continuous **20 Hz (`50 ms`)** live price / badge / sparkline updates during an 8-second programmatic scroll sweep (`9,600 pt` down & up; median of 3 cold launches). Scroll FPS measures the cadence of the 60 Hz timer driving the scroll. It does not count frames presented by the display.',
    '',
    '| Rank | Framework / Stack | Scroll FPS (60 Hz) | p50 / p95 / p99 (ms) | Drops >25 ms | App CPU (ms/s) | End Memory (`phys_footprint`) |',
    '| :---: | --- | ---: | --- | ---: | ---: | ---: |',
  ];
  const minCpu = Math.min(...ranked.map((r) => r.cpuMsPerSec));
  const minMem = Math.min(...ranked.map((r) => r.memEndMb));
  const maxFps = fmt(Math.max(...ranked.map((r) => r.fps)));
  ranked.forEach((r, idx) => {
    const rank = `**#${idx + 1}**`;
    const fps = fmt(r.fps) === maxFps ? `**${fmt(r.fps)}**` : fmt(r.fps);
    const pct = `${fmt(r.p50Ms)} / ${fmt(r.p95Ms)} / ${fmt(r.p99Ms)}`;
    const drops = r.drops25 === 0 ? `**${r.drops25}**` : String(r.drops25);
    const cpu = r.cpuMsPerSec === minCpu ? `**${fmt(r.cpuMsPerSec, 1)}**` : fmt(r.cpuMsPerSec, 1);
    const memVal = r.memEndMb === minMem ? `**${fmt(r.memEndMb, 1)} MiB**` : `${fmt(r.memEndMb, 1)} MiB`;
    const mem =
      includeRaw && r.memBeforeHermesMb ? `${memVal} *(${fmt(r.memBeforeHermesMb, 1)} MiB pre-Hermes)*` : memVal;
    lines.push(`| ${rank} | **${displayStackName(r)}** | ${fps} | ${pct} | ${drops} | ${cpu} | ${mem} |`);
  });

  if (includeRaw && ranked.some((r) => Array.isArray(r.rawRuns) && r.rawRuns.length > 0)) {
    lines.push('', '**Per-run raw samples (iPhone 12, 20 Hz CoinList):**', '');
    lines.push('| Rank | Arm | Run 1 | Run 2 | Run 3 |');
    lines.push('| :---: | --- | --- | --- | --- |');
    ranked.forEach((r, idx) => {
      const cells = [0, 1, 2].map((i) => {
        const s = r.rawRuns?.[i];
        return s
          ? `${fmt(s.fps)} FPS · p95 ${fmt(s.p95Ms)} ms · >25ms: ${s.drops25} · ${fmt(s.cpuMsPerSec, 1)} ms/s · ${fmt(s.memEndMb, 1)} MiB`
          : '—';
      });
      lines.push(`| **#${idx + 1}** | **${r.shortName}** | ${cells.join(' | ')} |`);
    });
  }
  return lines.join('\n');
}

function renderGalaxyCoinListSection(a18, includeRaw) {
  const ranked = rankCoinList(a18.A.coinlist20hz, a18.refreshHz);
  const unified = ranked.every((r) => r.fps != null);
  const lines = [`#### ${a18.name} (\`${a18.model}\`, ${a18.refreshHz} Hz, ${a18.os})`, ''];
  if (unified) {
    lines.push(
      '5,000 coins (`64 dp` rows), continuous **20 Hz (`50 ms`)** live quote ticks concurrently with an 8-second programmatic scroll sweep (median of 3 cold launches, `Choreographer` + `/proc/self/stat` CPU + `dumpsys meminfo` Total PSS).',
      '',
      '| Rank | Framework / Stack | Scroll FPS (90 Hz) | p50 / p95 / p99 (ms) | Drops >16.7 / >25 ms | App CPU (ms/s) | End Total PSS |',
      '| :---: | --- | ---: | --- | ---: | ---: | ---: |',
    );
    const minCpu = Math.min(...ranked.map((r) => r.cpuMsPerSec));
    const maxFps = fmt(Math.max(...ranked.map((r) => r.fps)), 1);
    const memVals = ranked.map((r) => r.memEndMb).filter((v) => v != null);
    const minMem = memVals.length ? Math.min(...memVals) : null;
    ranked.forEach((r, idx) => {
      const drops = `${fmtInt(r.drops16 ?? 0)} / ${fmtInt(r.drops25 ?? 0)}`;
      const cpuStr = r.cpuMsPerSec === minCpu ? `**${fmtComma(r.cpuMsPerSec, 1)}**` : fmtComma(r.cpuMsPerSec, 1);
      const memStr =
        r.memEndMb == null ? '—' : r.memEndMb === minMem ? `**${fmt(r.memEndMb, 1)} MB**` : `${fmt(r.memEndMb, 1)} MB`;
      lines.push(
        `| **#${idx + 1}** | **${displayStackName(r)}** | ${fmt(r.fps, 1) === maxFps ? `**${maxFps}**` : fmt(r.fps, 1)} | ${fmt(r.p50Ms)} / ${fmt(r.p95Ms)} / ${fmt(r.p99Ms)} | ${drops} | ${cpuStr} | ${memStr} |`,
      );
    });
    if (includeRaw && ranked.some((r) => Array.isArray(r.rawRuns) && r.rawRuns.length > 0)) {
      lines.push('', '**Per-run raw samples (Galaxy A18, 20 Hz CoinList):**', '');
      lines.push('| Rank | Arm | Run 1 | Run 2 | Run 3 |');
      lines.push('| :---: | --- | --- | --- | --- |');
      ranked.forEach((r, idx) => {
        const cells = [0, 1, 2].map((i) => {
          const s = r.rawRuns?.[i];
          return s
            ? `${fmt(s.fps, 1)} FPS · p95 ${fmt(s.p95Ms)} ms · >25ms: ${fmtInt(s.drops25)} · ${fmtComma(s.cpuMsPerSec, 1)} ms/s · ${fmt(s.memEndMb, 1)} MB`
            : '—';
        });
        lines.push(`| **#${idx + 1}** | **${r.shortName}** | ${cells.join(' | ')} |`);
      });
    }
  } else {
    lines.push(
      '5,000 coins, continuous **20 Hz** live quote updates concurrently with 90 Hz down/up scroll flings.',
      '',
      '| Rank | Framework | 20 Hz Down / Up FPS | Gaps >16.7 ms | 20 Hz App CPU (ms/s) | 20 Hz End PSS |',
      '| :---: | --- | ---: | ---: | ---: | ---: |',
    );
    ranked.forEach((r, idx) => {
      lines.push(
        `| **#${idx + 1}** | **${r.shortName}** | ${idx === 0 ? `**${fmt(r.fpsDown, 1)} / ${fmt(r.fpsUp, 1)}**` : `${fmt(r.fpsDown, 1)} / ${fmt(r.fpsUp, 1)}`} | ${fmt(r.gaps16Down, 1)} / ${fmt(r.gaps16Up, 1)} | ${idx === 0 ? `**${fmtComma(r.cpuDown, 1)} / ${fmtComma(r.cpuUp, 1)}**` : `${fmtComma(r.cpuDown, 1)} / ${fmtComma(r.cpuUp, 1)}`} | ${r.pssMb != null ? `${fmt(r.pssMb, 1)} MB` : '—'} |`,
      );
    });
  }
  return lines.join('\n');
}

function renderBallsDeviceSection(dev, unitMem, includeDeclarative) {
  const counts = Object.keys(dev.B?.ballsRef ?? {})
    .map(Number)
    .sort((a, b) => a - b);
  if (counts.length === 0) {
    return `#### ${dev.name} (\`${dev.model}\`, ${dev.refreshHz} Hz, ${dev.os})\n\n_Pending run on this device via \`pnpm bench:run --target ${dev.targetKey} --grep "B:"\`._`;
  }

  const topRanked = rankBallsCapacity(dev.B.ballsRef, dev.refreshHz);
  const bestSustained = Math.max(...topRanked.map((r) => r.sustainedBalls));
  const bestCpu = Math.min(...topRanked.filter((r) => r.sustainedBalls === bestSustained).map((r) => r.cpuMsPerSec));
  const hasRenderProbe = counts.some((c) =>
    (dev.B.ballsRef[String(c)] ?? []).some((r) => r.renderedBalls != null || r.movedBalls != null),
  );
  const armIds = ['bakenative-octane', 'bakenative-react', 'nitro-ui', 'react-native'].filter((id) =>
    counts.some((c) => (dev.B.ballsRef[String(c)] ?? []).some((r) => r.id === id)),
  );
  const shortNameOf = (id) => {
    for (const c of counts) {
      const found = (dev.B.ballsRef[String(c)] ?? []).find((r) => r.id === id);
      if (found?.shortName) return found.shortName;
    }
    return id;
  };

  const lines = [
    `#### ${dev.name} (\`${dev.model}\`, ${dev.refreshHz} Hz, ${dev.os})`,
    '',
    `Shared deterministic physics (\`examples/bouncing-balls/src/motion.js\`, safe-area stage above the 48 pt/dp controls, 2 s warm-up + 8 s steady-state measurement). Tested counts: \`${counts.map((c) => c.toLocaleString('en-US')).join(' → ')}\`.`,
    '',
    `**Sustained ball-count ranking (${dev.refreshHz} Hz target)**`,
    '',
    hasRenderProbe
      ? `| Rank | Framework / Stack | Sustained Balls | Verified Rendered / Moved | Rate @ Sustained | Drops >25 ms | App CPU (ms/s) | End Memory (${unitMem}) |`
      : `| Rank | Framework / Stack | Sustained Balls | Rate @ Sustained | Drops >25 ms | App CPU (ms/s) | End Memory (${unitMem}) |`,
    hasRenderProbe
      ? '| :---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |'
      : '| :---: | --- | ---: | ---: | ---: | ---: | ---: |',
  ];
  topRanked.forEach((r, idx) => {
    const capText =
      r.sustainedBalls > 0
        ? r.firstFailedBalls != null
          ? `${fmtComma(r.sustainedBalls, 0)} (fail @ ${fmtComma(r.firstFailedBalls, 0)})`
          : `${fmtComma(r.sustainedBalls, 0)}+`
        : `\`<${fmtComma(r.minTestedBalls, 0)}\``;
    const capCell = r.sustainedBalls === bestSustained && bestSustained > 0 ? `**${capText}**` : capText;
    const fpsStr = r.stalledJs
      ? `${fmt(r.fps)}* (\`${r.rafPerSec != null ? `${r.rafPerSec} rAF/s` : 'JS stalled'}\`)`
      : r.rafPerSec != null
        ? `${fmt(r.fps)} (\`${r.rafPerSec} rAF/s\`)`
        : fmt(r.fps);
    const verifiedCell =
      r.renderedBalls != null || r.movedBalls != null
        ? `${r.renderedBalls != null ? fmtComma(r.renderedBalls, 0) : '—'} / ${r.movedBalls != null ? fmtComma(r.movedBalls, 0) : '—'}`
        : '—';
    const cpuCell =
      r.sustainedBalls === bestSustained && r.cpuMsPerSec === bestCpu
        ? `**${fmtComma(r.cpuMsPerSec, 1)}**`
        : fmtComma(r.cpuMsPerSec, 1);
    const memCell = r.memEndMb != null ? `${fmt(r.memEndMb, 1)} ${unitMem}` : '—';
    const cols = [
      `**#${idx + 1}**`,
      `**${displayStackName(r)}**`,
      capCell,
      ...(hasRenderProbe ? [verifiedCell] : []),
      fpsStr,
      fmtInt(r.drops25),
      cpuCell,
      memCell,
    ];
    lines.push(`| ${cols.join(' | ')} |`);
  });

  lines.push(
    '',
    '**Results by ball count**',
    '',
    `| Balls | ${armIds.map(shortNameOf).join(' | ')} |`,
    `| ---: | ${armIds.map(() => '---').join(' | ')} |`,
  );

  for (const c of counts) {
    const arr = dev.B.ballsRef[String(c)] ?? [];
    const minCpu = Math.min(...arr.map((r) => r.cpuMsPerSec));
    const ranked = rankBalls(arr, dev.refreshHz, c);
    const rankOf = new Map(ranked.map((r, i) => [r.id ?? r.shortName, i + 1]));
    const byId = new Map(arr.map((r) => [r.id ?? r.shortName, r]));
    const cells = armIds.map((id) => {
      const r = byId.get(id);
      if (!r) return '—';
      const rk = rankOf.get(id);
      const pass = isBallCountSustained(r, c, dev.refreshHz);
      const badge = pass ? 'Pass' : 'Fail';
      const cpu =
        r.cpuMsPerSec === minCpu ? `**${fmtComma(r.cpuMsPerSec, 1)} ms/s**` : `${fmtComma(r.cpuMsPerSec, 1)} ms/s`;
      const mem = r.memEndMb != null ? ` · ${fmt(r.memEndMb, 1)} ${unitMem}` : '';
      const renderTag =
        r.renderedBalls != null &&
        r.movedBalls != null &&
        (r.renderedBalls < Math.floor(c * 0.98) || r.movedBalls < Math.floor(c * 0.95))
          ? ` · ${r.movedBalls}/${r.renderedBalls} moved`
          : '';
      const fpsTag = r.stalledJs
        ? `${fmt(r.fps, 1)}* (${r.rafPerSec != null ? `${r.rafPerSec} rAF/s` : 'stalled'})`
        : r.rafPerSec != null && r.rafPerSec < dev.refreshHz - 3
          ? `${fmt(r.fps, 1)} FPS (${r.rafPerSec} rAF/s)`
          : `${fmt(r.fps, 1)} FPS (\`${fmtInt(r.drops25)}\`)`;
      return `**#${rk}** · ${badge} · ${fpsTag}${renderTag} · ${cpu}${mem}`;
    });
    lines.push(`| **${c.toLocaleString('en-US')}** | ${cells.join(' | ')} |`);
  }

  if (counts.some((c) => (dev.B.ballsRef[String(c)] ?? []).some((r) => r.stalledJs))) {
    lines.push(
      '',
      '*\\*Display FPS does not measure how often the balls move. Marked runs had little or no motion despite high display FPS.*',
    );
  }

  if (includeDeclarative && dev.B?.ballsDeclarative && Object.keys(dev.B.ballsDeclarative).length > 0) {
    const dCounts = Object.keys(dev.B.ballsDeclarative)
      .map(Number)
      .sort((a, b) => a - b);
    const dArmIds = ['bakenative-octane', 'bakenative-react', 'react-native'].filter((id) =>
      dCounts.some((c) => (dev.B.ballsDeclarative[String(c)] ?? []).some((r) => r.id === id)),
    );
    const dShortNameOf = (id) => {
      for (const c of dCounts) {
        const found = (dev.B.ballsDeclarative[String(c)] ?? []).find((r) => r.id === id);
        if (found?.shortName) return found.shortName;
      }
      return id;
    };
    lines.push(
      '',
      `**Earlier declarative state/signal measurements, excluded from the capacity ranking (\`${dCounts.join(' → ')}\` balls):**`,
      '',
      `| Balls | ${dArmIds.map(dShortNameOf).join(' | ')} |`,
      `| ---: | ${dArmIds.map(() => '---').join(' | ')} |`,
    );
    for (const c of dCounts) {
      const arr = dev.B.ballsDeclarative[String(c)] ?? [];
      const ranked = rankBalls(arr, dev.refreshHz);
      const rankOf = new Map(ranked.map((r, i) => [r.id ?? r.shortName, i + 1]));
      const byId = new Map(arr.map((r) => [r.id ?? r.shortName, r]));
      const cells = dArmIds.map((id) => {
        const r = byId.get(id);
        if (!r) return '—';
        const rk = rankOf.get(id);
        const note = r.asyncJsNote ? '*' : '';
        return `**#${rk}** · ${fmt(r.fps, 1)} FPS (\`${fmtInt(r.drops25)}\`) · ${fmtComma(r.cpuMsPerSec, 1)} ms/s${note} · ${fmt(r.memEndMb, 1)} ${unitMem}`;
      });
      lines.push(`| **${c.toLocaleString('en-US')}** | ${cells.join(' | ')} |`);
    }
    lines.push('', '*\\*The display FPS counter can stay high when animation updates lag.*');
  }

  return lines.join('\n');
}

function renderColdStartTable(title, subtitle, rows, memUnit, includeRaw) {
  if (!rows || rows.length === 0) return '';
  const ranked = rankColdStart(rows);
  const hasAmStart = ranked.some((r) => r.amStartMs != null);
  const hasApk = ranked.some((r) => r.apkSizeMb != null);

  const headers = [
    'Rank',
    'Framework / Stack',
    'First Content (median [min–max])',
    'JS ready signal (median)',
    ...(hasAmStart ? ['`am start -W`'] : []),
    `Mem @ First (${memUnit})`,
    ...(hasApk ? ['APK Size'] : []),
    ...(includeRaw ? ['Notes'] : []),
  ];
  const aligns = [
    ':---:',
    '---',
    '---:',
    '---:',
    ...(hasAmStart ? ['---:'] : []),
    '---:',
    ...(hasApk ? ['---:'] : []),
    ...(includeRaw ? ['---'] : []),
  ];

  const lines = [`**${title}**`, '', subtitle, '', `| ${headers.join(' | ')} |`, `| ${aligns.join(' | ')} |`];
  ranked.forEach((r, idx) => {
    const fc =
      r.firstContentMs != null
        ? r.minMs != null && r.maxMs != null
          ? `${idx === 0 ? `**${fmt(r.firstContentMs, 2)} ms**` : `${fmt(r.firstContentMs, 2)} ms`} \`[${fmt(r.minMs, 1)}–${fmt(r.maxMs, 1)}]\``
          : `${idx === 0 ? `**${fmt(r.firstContentMs, 2)} ms**` : `${fmt(r.firstContentMs, 2)} ms`}`
        : '—';
    const inter = r.interactiveMs != null ? `${fmt(r.interactiveMs, 2)} ms` : 'Not measured';
    const mem = r.memAtFirstMb != null ? `${fmt(r.memAtFirstMb, 2)} ${memUnit}` : '—';
    const cols = [
      `**#${idx + 1}**`,
      `**${displayStackName(r)}**`,
      fc,
      inter,
      ...(hasAmStart ? [r.amStartMs != null ? `${fmt(r.amStartMs, 1)} ms` : '—'] : []),
      mem,
      ...(hasApk ? [r.apkSizeMb != null ? `${fmt(r.apkSizeMb, 2)} MiB` : '—'] : []),
      ...(includeRaw ? [r.notes ?? '—'] : []),
    ];
    lines.push(`| ${cols.join(' | ')} |`);
  });

  if (includeRaw && ranked.some((r) => Array.isArray(r.runs) && r.runs.length > 0)) {
    lines.push('', `Raw 5-launch \`firstContentMs\` samples (${title}):`);
    ranked.forEach((r, idx) => {
      if (r.runs?.length) {
        lines.push(`- **#${idx + 1} ${r.shortName}**: \`[${r.runs.map((x) => fmt(x, 2)).join(', ')}]\` ms`);
      }
    });
  }
  return lines.join('\n');
}

function renderColdStartDeviceSection(dev, memUnit, includeRaw) {
  const blocks = [`#### ${dev.name} (\`${dev.model}\`, ${dev.refreshHz} Hz, ${dev.os})`];
  if (dev.C?.methodology) {
    blocks.push(dev.C.methodology);
  }
  if (dev.C?.norrow?.length) {
    blocks.push(
      renderColdStartTable(
        'Realistic Storefront App — Norrow (3,000-product catalog, hero and product photos)',
        '5 interleaved cold launches after 1 uncounted priming launch; stops once the full storefront layout and decoded photos are committed.',
        dev.C.norrow,
        memUnit,
        includeRaw,
      ),
    );
  } else {
    blocks.push(
      `_Pending Norrow cold-start run on this device via \`pnpm bench:run --target ${dev.targetKey} --grep "C:"\`._`,
    );
  }
  return blocks.filter(Boolean).join('\n\n');
}

function renderFirstInteractionDeviceSection(dev, includeTraceLinks = true) {
  const rows = rankFirstInteraction(dev.D?.firstInteraction ?? []);
  if (!rows.length) return '';
  const lines = [
    `#### ${dev.name} (\`${dev.model}\`, ${dev.refreshHz} Hz, ${dev.os})`,
    '',
    "First-tap responsiveness across early tap offsets (`0 / 16 / 50 / 100 / 200 ms` after first visible content) plus warm second-tap latency. Bake Native runs an eager Norrow build with Pre-Hermes event queueing (capturing Frame-0 taps before Hermes starts); Nitro UI runs Static Hermes AOT and React Native runs Fabric. Note: Bake Native's `Orders` tab renders the full courier SVG map + delivery tracker + past orders, while Nitro UI and React Native render the past-orders list.",
    '',
    '| Rank | Configuration | First Content | JS Ready | Time to First Interaction (0 ms tap) | First Tap Latency | Early Tap Capture | Warm Second Tap | Trace |',
    '| :---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
  ];
  rows.forEach((r, idx) => {
    const traceLink = includeTraceLinks && r.traceSummary?.traceFile ? `[Trace](${r.traceSummary.traceFile})` : '—';
    lines.push(
      `| **#${idx + 1}** | **${r.shortName}** | ${fmt(r.firstContentMs)} ms | ${r.jsReadyMs != null ? `${fmt(r.jsReadyMs)} ms` : '—'} | ${r.firstSuccessfulInteractionMs != null ? `**${fmt(r.firstSuccessfulInteractionMs)} ms**` : 'Dropped'} | ${r.firstTapLatencyMs != null ? `${fmt(r.firstTapLatencyMs)} ms` : '—'} | **${fmt(r.earlyTapSuccessRate, 0)}%** | ${r.secondTapLatencyMs != null ? `${fmt(r.secondTapLatencyMs)} ms` : '—'} | ${traceLink} |`,
    );
  });

  for (const r of rows) {
    if (!Array.isArray(r.byDelay) || !r.byDelay.length) continue;
    lines.push('', `**Early-tap sweep — ${r.shortName}:**`, '');
    lines.push(
      '| Tap Offset (+ms after first content) | Early Tap Capture | Pre-Hermes Queued | Time to First Interaction | First Tap Latency | Warm Second Tap | Trace |',
    );
    lines.push('| ---: | ---: | ---: | ---: | ---: | ---: | :---: |');
    for (const b of r.byDelay) {
      const link = includeTraceLinks && b.traceSummary?.traceFile ? `[JSON](${b.traceSummary.traceFile})` : '—';
      lines.push(
        `| +${b.tapDelayMs} ms | ${fmt(b.earlyTapSuccessRate, 0)}% | ${fmt(b.preHermesQueuedRate, 0)}% | ${b.firstSuccessfulInteractionMs != null ? `${fmt(b.firstSuccessfulInteractionMs)} ms` : 'Dropped'} | ${b.firstTapLatencyMs != null ? `${fmt(b.firstTapLatencyMs)} ms` : '—'} | ${b.secondTapLatencyMs != null ? `${fmt(b.secondTapLatencyMs)} ms` : '—'} | ${link} |`,
      );
    }
  }
  return lines.join('\n');
}

function fmtKiB(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function renderLarge20DeviceSection(dev, includeTraceLinks = true) {
  const rows = rankFirstInteraction(dev.E?.large20 ?? []);
  if (!rows.length) return '';
  const unit = dev.platform === 'ios' ? 'MiB' : 'MB';
  const lines = [
    `#### ${dev.name} (\`${dev.model}\`, ${dev.refreshHz} Hz, ${dev.os}) — 20-Screen Heavy Catalog App (4-Way)`,
    '',
    `Shared 20-screen workload (~2 MiB JS, 1,200 indexed catalog items per screen, ${rows[0].interactionRuns.length} interleaved cold launches per build after one priming launch). Bake Native uses pre-baked Frame 0 with resumable QRL (Octane) or resumes after the frame (React). Nitro UI runs Static Hermes AOT and React Native runs Fabric with Hermes. Metrics come from native Perfetto traces.`,
    '',
    `| Rank | Configuration | First Frame | Time to First Interaction (0 ms tap) | Pre-Hermes Queued | Warm 2nd Tap | Memory @ First | Memory After Tap | Trace |`,
    '| :---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
  ];
  const minFc = Math.min(...rows.map((r) => r.firstContentMs));
  const minInter = Math.min(...rows.map((r) => r.firstSuccessfulInteractionMs ?? 99999));
  const minMem = Math.min(...rows.map((r) => r.memAtFirstMb ?? 99999));
  rows.forEach((r, idx) => {
    const fc = r.firstContentMs === minFc ? `**${fmt(r.firstContentMs)} ms**` : `${fmt(r.firstContentMs)} ms`;
    const inter =
      r.firstSuccessfulInteractionMs === minInter
        ? `**${fmt(r.firstSuccessfulInteractionMs)} ms**`
        : `${fmt(r.firstSuccessfulInteractionMs)} ms`;
    const mem1 = r.memAtFirstMb === minMem ? `**${fmt(r.memAtFirstMb)} ${unit}**` : `${fmt(r.memAtFirstMb)} ${unit}`;
    const link = includeTraceLinks && r.traceSummary?.traceFile ? `[Trace](${r.traceSummary.traceFile})` : '—';
    lines.push(
      `| **#${idx + 1}** | **${r.shortName}** | ${fc} | ${inter} | ${fmt(r.preHermesQueuedRate ?? 0, 0)}% | ${r.secondTapLatencyMs != null ? `${fmt(r.secondTapLatencyMs)} ms` : '—'} | ${mem1} | ${fmt(r.memEndMb)} ${unit} | ${link} |`,
    );
  });
  return lines.join('\n');
}

function renderResumabilitySection(data, includeTraceLinks = true) {
  const res = data.resumability;
  if (!res?.arms?.length) return '';
  const multi = res.arms.filter((a) => a.suite === 'multi-screen-20');
  const heavy = res.arms.filter((a) => a.suite !== 'multi-screen-20');
  const lines = [
    `Cold OS-process Hermes + Rolldown + pre-baked snapshot measurements (${res.runs} runs, ${res.warmup} warm-up, updated \`${res.updatedAt}\`). Every arm's timings are derived from a Perfetto-compatible execution trace.`,
  ];

  const renderGroup = (title, items) => {
    if (!items.length) return;
    lines.push('', `#### ${title}`, '');
    lines.push(
      '| Arm | Boot Bytecode | Loaded @ Tap | Chunks (Boot → Tap) | Frame 0 Baked | JS Ready (Dead-Zone) | First Tap | Warm 2nd Tap | 1-Screen Delta | Trace |',
    );
    lines.push('| --- | ---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: | :---: |');
    for (const a of items) {
      const link = includeTraceLinks && a.traceSummary?.traceFile ? `[JSON](${a.traceSummary.traceFile})` : '—';
      lines.push(
        `| **${a.id}** | ${fmtKiB(a.bootHbcBytes)} | ${fmtKiB(a.loadedChunksBytes ?? a.bootHbcBytes)} | ${a.chunksLoadedOnBoot} → ${a.chunksLoadedAfterTap} | ${fmt(a.median?.bakedCommitMs)} ms | **${fmt(a.median?.jsReadyMs)} ms** | ${fmt(a.median?.interactionMs)} ms | ${a.median?.secondTapMs != null ? `${fmt(a.median.secondTapMs)} ms` : '—'} | ${a.otaDeltaBytes != null ? fmtKiB(a.otaDeltaBytes) : '—'} | ${link} |`,
      );
    }
  };

  renderGroup('20-Screen App: Monolithic vs Resumable after frame vs Resumable QRL', multi);
  renderGroup('Heavy-Feature App: Eager vs Lazy vs Resumable', heavy);
  return lines.join('\n');
}

export function renderResultsReadme(data) {
  const devices = orderedDevices(data);
  const deviceListStr = devices.map((d) => `**${d.name}** (\`${d.model}\`, ${d.refreshHz} Hz, ${d.os})`).join(' and ');
  const desktopRows = data.desktop.map(
    (d) => `| ${d.platform} | ${d.gpuBackend} | ${d.bnCore} | ${d.bnJsi} | ${d.gpui} | \`${d.checkSummary}\` |`,
  );

  const sectionA = devices.map((d) => renderCoinListDeviceSection(d, true)).join('\n\n');
  const sectionB = devices
    .map((d) => renderBallsDeviceSection(d, d.platform === 'ios' ? 'MiB' : 'MB', d.platform === 'ios'))
    .join('\n\n');
  const sectionC = devices
    .map((d) => renderColdStartDeviceSection(d, d.platform === 'ios' ? 'MiB' : 'MB', true))
    .join('\n\n');
  const sectionD = devices
    .map((d) => renderFirstInteractionDeviceSection(d, true))
    .filter(Boolean)
    .join('\n\n');
  const sectionELarge20 = devices
    .map((d) => renderLarge20DeviceSection(d, true))
    .filter(Boolean)
    .join('\n\n');
  const sectionE = [sectionELarge20, renderResumabilitySection(data, true)].filter(Boolean).join('\n\n');

  return `<!-- GENERATED BY benchmarks/render-results.ts FROM benchmarks/results/latest.json — DO NOT EDIT BY HAND -->
# Bake Native Signal Engine Real-Device & Desktop Benchmark Report

Latest trace-backed measurements organized by benchmark variable (**A · 20 Hz CoinList**, **B · Bouncing Balls Scaling**, **C · Cold Start**, **D · First Interaction**, **E · Resumability**) across ${deviceListStr}, plus headless Hermes resumability traces and Rust GPUI desktop verification.

Only the latest measurements are kept in this document. Re-run and refresh automatically against whichever physical iOS or Android device is connected via \`pnpm bench:run\` (powered by \`e2e\`).

- **Updated:** \`${data.updatedAt}\`
- **Source of truth:** [\`benchmarks/results/latest.json\`](./latest.json)
- **Perfetto traces:** [\`benchmarks/results/traces/\`](./traces/)
- **Automated runner:** \`pnpm bench:run\` (\`tests/e2e/e2e.bench.config.ts\` → \`benchmarks/render-results.ts\`)

---

## Overall Ranking Summary (A / B / C)

${renderSummaryTable(data)}

---

## A. 5,000-Coin Virtualized List — Continuous 20 Hz Live Quotes + Scroll

${sectionA}

---

## B. Bouncing Balls — Sustained Ball Count Capacity

${sectionB}

---

## C. Cold Start — Process Birth → First Filled Content

${sectionC}

---
${
  sectionD
    ? `
## D. First Interaction — Early Tap Capture & Replay

${sectionD}

---
`
    : ''
}${
    sectionE
      ? `
## E. Resumability — Boot Shell & On-Demand QRL Chunk Loading

${sectionE}

---
`
      : ''
  }
## Desktop Verification — Unified Rust GPUI Desktop Host (\`bake-host-gpui\`)

| Platform | GPU Backend | \`bn-core\` | \`bn-jsi\` | \`bake-host-gpui\` | \`bake_gpui_check\` (Norrow) |
| --- | --- | ---: | ---: | ---: | --- |
${desktopRows.join('\n')}

---

${renderMethodologySection()}

---

## How to reproduce the rankings

- **CoinList** groups builds within 1 FPS of refresh, then compares CPU, memory and gaps over 25 ms.
- **Animation** ranks sustained ball counts. Ties compare rates at the same next failed count when they differ by over one callback per second, then drops and CPU.
- **Cold start** ranks first content, then memory at that point.
- **First interaction** ranks tap capture, then Time to First Interaction, first tap latency and warm second tap latency.

From the repository root, run this command to list the winners.

\`\`\`sh
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { benchmarkCases } from "./benchmarks/ranking.ts";
  const data = JSON.parse(readFileSync("benchmarks/results/latest.json"));
  for (const test of benchmarkCases(data))
    console.log(test.section, test.device.name, test.ranked[0].shortName)'
\`\`\`

## Re-running the Benchmarks

On the benchmark machine, connect and unlock the phone and run:

\`\`\`bash
pnpm bench:run --target ios
pnpm bench:run --target android
pnpm bench:resumability
\`\`\`

The command measures A/B/C/D/E1 on physical hardware (deriving all metrics from Perfetto-compatible traces), records separate four-way takes for A/B/C/E1, then updates the MP4s, posters, traces, rankings and docs together. Add \`--deploy\` to publish to bake-native.com or \`--grep C1\` / \`--grep D1\` to run a single section. For a measurement-only run, use \`--skip-video\`. Compare any two traces phase-by-phase with \`pnpm bench:trace-diff <before.trace.json> <after.trace.json>\`.

- **CoinList:** Install Python 3 for the first source build. The runner generates 5,000 coins with 48-point histories and verifies the source fixture by SHA-256. Build the Android reference APKs with that same \`benchmarks/.cache/coins.json\` file. The runner cannot check the data inside prebuilt APKs. Each app updates four subscribed rows every 50 ms with the same seeded price feed. The rows can differ because each list manages its own recycling pool.
- **Nitro UI:** Prepare the external workspaces and reference APKs with \`nitro-ui-renderer@${NITRO_VERSION}\`. Rebuild the reference APKs whenever the SDK or benchmark source changes.
- **iOS:** Use a Mac with Xcode and the signed iOS benchmark workspaces. Connect the iPhone by USB for screen recording.
- **Android:** Use a physical device visible to \`adb devices\` and the prepared release APKs. The Windows runner reads \`C:/bakebuild/bench-a18\` by default. Set \`BENCH_ANDROID_WORKSPACE\` on another host with the same workspace layout, or set \`BENCH_ANDROID_APKS\` to a directory containing the nine APKs named in [the arm catalog](../android-arms.ts). In the prepared workspace, the runner builds the Bake Native APKs from this checkout and installs the correct variant for each workload. Keep the pinned Nitro UI and React Native APKs in that workspace. The Android source build needs the SDK/NDK, Hermes artifacts and \`cargo-ndk\`.
- **Video:** Install \`ffmpeg\` and \`ffprobe\` and have Chrome, Edge or Playwright Chromium available. Use \`pnpm bench:video --target android\` to re-record from the current measurements without re-running them.

Use \`pnpm bench:render\` to regenerate the docs from \`latest.json\` alone.
`;
}

export function renderComparisonMdx(data) {
  const cases = benchmarkCases(data);
  const devices = orderedDevices(data);
  const catalog = devices.filter((d) => d.E?.large20?.length);
  const scroll = devices.filter((d) => d.A?.coinlist20hz?.length);
  const charts = (name, targets) => {
    const panels = targets.map((d) => `<${name} device="${d.key}" />`);
    if (targets.length < 2 || !['Large20Chart', 'CoinListChart'].includes(name)) return panels.join('\n\n');
    const labels = targets.map(shortDeviceLabel);
    const tabs = panels.map((panel, i) => `<Tab value="${labels[i]}">\n${panel}\n</Tab>`);
    return `<Tabs items={${JSON.stringify(labels)}} groupId="comparison-device">\n${tabs.join('\n')}\n</Tabs>`;
  };
  const octane = (mode) => data.resumability?.arms?.find((r) => r.id === `octane-20screen-${mode}`);
  const qrl = octane('resumable-qrl');
  const mono = octane('monolithic');
  const comparisons = catalog.flatMap((d) => {
    const octane = d.E.large20.find((r) => r.id === 'bakenative-octane');
    const rn = d.E.large20.find((r) => r.id === 'react-native');
    if (!octane || !rn) return [];
    const delta = rn.firstSuccessfulInteractionMs - octane.firstSuccessfulInteractionMs;
    return [
      `On ${shortDeviceLabel(d)}, Octane + QRL showed the first tap result **${fmt(Math.abs(delta))} ms ${delta >= 0 ? 'earlier' : 'later'}** than React Native.`,
    ];
  });

  return `---
title: Performance comparison
description: Compare First Frame, Time to First Interaction and Frame Drops on physical phones.
---

{/* GENERATED BY benchmarks/render-results.ts FROM benchmarks/results/latest.json — DO NOT EDIT BY HAND */}

<BenchmarkUpdatedBanner compact />

## What we measure

1. **First Frame** — How long from cold launch until the first screen shows content?
2. **Time to First Interaction** — How long from cold launch until the first tap visibly changes the counter?
3. **Frame Drops** — How often does scrolling stall while live data changes?

Lower is better for all three. [Jump to scrolling](#frame-drops-while-scrolling).

${
  catalog.length
    ? `## From launch to the first tap

[Large20](/benchmarks/large20.ts) is a synthetic app with 20 screens and 24,000 products.
The probe taps **Increment** at first content. Select a time to pause all four counters.

${charts('Large20Chart', catalog)}

<details>
<summary>Exact launch times and tap latency</summary>

${comparisons.join('\n\n')}

**Tap latency** measures only the time from tap to visible change.

${catalog.map(renderLaunchTable).join('\n\n')}

</details>

<details>
<summary>How we built and measured Large20</summary>

One generator gives all four builds the same seeded data and indexing code for 1,200 items per screen.
Each build prepares six sample products. Row spacing affects how many fit onscreen.

The animation uses medians from interleaved cold launches after one warmup per build.

Bake Native’s Octane and React builds show a prebuilt frame and can queue taps before Hermes starts.
[Octane + QRL](/docs/concepts/resumability) loads the handler on demand. React resumes after the frame.

Nitro UI uses Static Hermes and React Native uses Fabric. Both reference apps import all screens and select the first directly.
Bake Native uses routers.

This workload rewards deferring unused screens and does not measure navigating to them.

</details>`
    : ''
}

${
  scroll.length
    ? `## Frame Drops while scrolling

This separate test scrolls 5,000 coins for eight seconds while prices update 20 times per second.
On Android, a gap over 25 ms counts toward both thresholds.

iOS measures scroll timer ticks and Android measures Choreographer callbacks.
Gaps indicate stalls without counting missed display frames directly.
Counts are medians across runs.

${charts('CoinListChart', scroll)}

<details>
<summary>Exact scroll rates and gap counts</summary>

${scroll.map(renderScrollTable).join('\n\n')}

</details>`
    : ''
}

## More benchmarks

${
  data.resumability?.arms?.length
    ? `<details>
<summary>What does Hermes run at startup?</summary>

This separate test starts a fresh Hermes process without a phone UI.
${
  qrl && mono
    ? `Octane spent **${fmt(mono.median.evalBundleMs)} ms** evaluating the full bundle at startup and **${fmt(qrl.median.evalBundleMs)} ms** evaluating the QRL shell.

[Hermes](https://engineering.fb.com/2019/07/12/android/hermes/) can load bytecode pages on demand.
Both startup work and file size changed, so this test cannot isolate the effect of size.

**Octane + QRL loaded ${fmtKiB(qrl.bootHbcBytes)} at boot and ${fmtKiB(qrl.loadedChunksBytes)} total by the first tap** from a ${fmtKiB(qrl.bootHbcBytes + qrl.lazyChunksBytes)} bundle.`
    : ''
}

The bars count whole files. Actual disk reads can differ. JS readiness excludes chunks loaded later.

<ResumabilityChart />

</details>`
    : ''
}

<details>
<summary>Animation capacity</summary>

When reported, rendered and moving counts must reach 98% and 95% of the target respectively, rounded down.
Both display FPS and animation callbacks per second must reach the refresh rate minus 3.5.

The limit for gaps over 25 ms is five at 60 Hz and eight at 90 Hz. Two of up to three trials must pass.

${charts(
  'BallsScalingChart',
  devices.filter((d) => d.B?.ballsRef),
)}

</details>

<details>
<summary>Norrow storefront and first tap</summary>

Norrow uses eager Bake Native builds. The storefronts differ in layout and image count.

Bake Native’s Orders tab includes a courier map and delivery tracker alongside past orders.
Nitro UI and React Native show past orders only.

${charts(
  'FirstInteractionChart',
  devices.filter((d) => d.D?.firstInteraction?.length),
)}

</details>

<details>
<summary>Norrow cold launch and JavaScript readiness</summary>

This separate cold start test ranks first visible content. The JS ready signal comes from the app.
It does not measure tap response.

${charts(
  'ColdStartChart',
  devices.filter((d) => d.C?.norrow?.length),
)}

${renderStartupTable(cases)}

</details>

<details>
<summary>Desktop verification</summary>

These checks confirm that Norrow runs on desktop. They do not rank desktop performance.

<DesktopVerificationCard summaryOnly />

</details>

## Verify these results

Videos show separate release runs. Large20 includes a second tap after the counter changes.
See the [full tables and ranking rules](https://github.com/gronxb/bake-native/blob/main/benchmarks/results/README.md) or the [glossary](/docs/reference/glossary).

Download the [measurement data](/benchmarks/measurements.json), [ranking code](/benchmarks/ranking.ts) and [trace index](/benchmarks/traces/index.json).
Open individual traces in [Perfetto](https://ui.perfetto.dev) or Chrome DevTools.
`;
}

const timingFields = [
  'fps',
  'fpsDown',
  'fpsUp',
  'rafPerSec',
  'stalledJs',
  'renderedBalls',
  'movedBalls',
  'sustained',
  'p50Ms',
  'p95Ms',
  'p99Ms',
  'drops16',
  'drops25',
  'gaps16Down',
  'gaps16Up',
  'cpuMsPerSec',
  'cpuDown',
  'cpuUp',
  'memEndMb',
  'pssMb',
  'firstContentMs',
  'minMs',
  'maxMs',
  'interactiveMs',
  'interactiveRuns',
  'didLoadMs',
  'amStartMs',
  'memAtFirstMb',
  'apkSizeMb',
  'matchedViews',
  'totalViews',
  'loadedImages',
  'runs',
  'jsReadyMs',
  'firstSuccessfulInteractionMs',
  'firstTapLatencyMs',
  'earlyTapSuccessRate',
  'preHermesQueuedRate',
  'secondTapLatencyMs',
  'firstContentRuns',
  'interactionRuns',
  'byDelay',
  'traceSummary',
];

function publicMeasurements(data) {
  const fields = (row) =>
    Object.fromEntries(timingFields.flatMap((key) => (row[key] === undefined ? [] : [[key, row[key]]])));
  const rows = (items) =>
    items.map((row) => {
      const version = row.name?.match(/\b\d+\.\d+\.\d+\b/)?.[0];
      return {
        id: row.id,
        shortName: row.shortName,
        ...(version ? { version } : {}),
        ...fields(row),
        ...(row.rawRuns ? { rawRuns: row.rawRuns.map(fields) } : {}),
      };
    });
  const sweep = (counts) => Object.fromEntries(Object.entries(counts).map(([count, items]) => [count, rows(items)]));
  const devices = Object.fromEntries(
    Object.entries<any>(data.devices).map(([key, d]) => [
      key,
      {
        name: d.name,
        platform: d.platform,
        model: d.model,
        os: d.os,
        refreshHz: d.refreshHz,
        ...(d.A?.coinlist20hz ? { A: { coinlist20hz: rows(d.A.coinlist20hz) } } : {}),
        ...(d.B?.ballsRef
          ? {
              B: {
                ballsRef: sweep(d.B.ballsRef),
                ...(d.B.ballsDeclarative ? { ballsDeclarative: sweep(d.B.ballsDeclarative) } : {}),
              },
            }
          : {}),
        ...(d.C?.norrow ? { C: { norrow: rows(d.C.norrow) } } : {}),
        ...(d.D?.firstInteraction ? { D: { firstInteraction: rows(d.D.firstInteraction) } } : {}),
        ...(d.E?.large20 ? { E: { large20: rows(d.E.large20) } } : {}),
      },
    ]),
  );
  return {
    schemaVersion: data.schemaVersion,
    updatedAt: data.updatedAt,
    devices,
    ...(data.resumability ? { resumability: data.resumability } : {}),
  };
}

function collectPublishedTraceOutputs() {
  if (!existsSync(TRACES_DIR)) return [];
  const files = readdirSync(TRACES_DIR)
    .filter((name) => name.endsWith('.trace.json'))
    .sort();
  const outputs: Array<[string, string]> = [];
  const indexEntries = [];
  for (const name of files) {
    const content = readFileSync(resolve(TRACES_DIR, name), 'utf8');
    outputs.push([resolve(PUBLIC_TRACES, name), content]);
    try {
      const parsed = JSON.parse(content);
      const m = parsed.metadata ?? {};
      indexEntries.push({
        file: `/benchmarks/traces/${name}`,
        section: m.section,
        workload: m.workload,
        deviceKey: m.deviceKey ?? null,
        armId: m.armId,
        shortName: m.shortName,
        platform: m.platform,
        traceSource: m.traceSource,
        recordedAt: m.recordedAt,
        commitSha: m.commitSha ?? null,
        eventCount: Array.isArray(parsed.traceEvents) ? parsed.traceEvents.length : 0,
      });
    } catch {}
  }
  outputs.push([
    resolve(PUBLIC_TRACES, 'index.json'),
    `${JSON.stringify({ schemaVersion: 1, count: indexEntries.length, traces: indexEntries }, null, 2)}\n`,
  ]);
  return outputs;
}

export function renderAll({ check = false, jsonPath = LATEST_JSON } = {}) {
  const data = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const outputs = [
    [RESULTS_MD, renderResultsReadme(data)],
    [COMPARISON_MDX, renderComparisonMdx(data)],
    [DOCS_DATA_JSON, `${JSON.stringify(data, null, 2)}\n`],
    [resolve(PUBLIC_RESULTS, 'measurements.json'), `${JSON.stringify(publicMeasurements(data), null, 2)}\n`],
    [
      resolve(PUBLIC_RESULTS, 'large20.ts'),
      readFileSync(new URL('./apps/large20/generate.ts', import.meta.url), 'utf8'),
    ],
    [resolve(PUBLIC_RESULTS, 'ranking.ts'), readFileSync(new URL('./ranking.ts', import.meta.url), 'utf8')],
    ...collectPublishedTraceOutputs(),
  ];

  if (check) {
    for (const device of orderedDevices(data)) {
      const video = device.E?.video;
      if (!video) continue;
      for (const asset of [video.src, video.poster]) {
        if (!asset || !existsSync(resolve(REPO, 'docs/public', '.' + asset))) {
          throw new Error(`Missing Large20 recording asset for ${device.key}: ${asset}`);
        }
      }
      assert.deepEqual(
        video.order,
        rankFirstInteraction(device.E.large20).map((r) => r.id),
        `Stale Large20 video ranking for ${device.key}. Re-record with pnpm bench:video --target ${device.platform} --only e`,
      );
    }
    const stale = outputs.filter(([path, expected]) => !existsSync(path) || readFileSync(path, 'utf8') !== expected);
    if (stale.length) {
      throw new Error(
        `Benchmark outputs out of sync: ${stale.map(([path]) => path).join(', ')}. Run: pnpm bench:render`,
      );
    }
    return { updated: false, files: [] };
  }

  for (const [path, content] of outputs) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  return { updated: true, files: outputs.map(([path]) => path) };
}

function runSelftest() {
  const rankedCoin60 = rankCoinList(
    [
      { shortName: 'RN', fps: 53.9, drops25: 74, cpuMsPerSec: 540, memEndMb: 70 },
      { shortName: 'Nitro', fps: 60.0, drops25: 0, cpuMsPerSec: 254, memEndMb: 34 },
      { shortName: 'BN-O', fps: 59.1, drops25: 1, cpuMsPerSec: 240, memEndMb: 32 },
      { shortName: 'BN-R', fps: 59.61, drops25: 0, cpuMsPerSec: 254, memEndMb: 31 },
    ],
    60,
  );
  assert.deepEqual(
    rankedCoin60.map((x) => x.shortName),
    ['BN-O', 'BN-R', 'Nitro', 'RN'],
  );

  const rankedCoin90 = rankCoinList(
    [
      { shortName: 'BelowFloor', fps: 88.4, drops25: 0, cpuMsPerSec: 150, memEndMb: 50 },
      { shortName: 'SmoothHighCpu', fps: 90.0, drops25: 0, cpuMsPerSec: 400, memEndMb: 80 },
      { shortName: 'SmoothLowCpu', fps: 89.1, drops25: 0, cpuMsPerSec: 320, memEndMb: 90 },
    ],
    90,
  );
  assert.deepEqual(
    rankedCoin90.map((x) => x.shortName),
    ['SmoothLowCpu', 'SmoothHighCpu', 'BelowFloor'],
  );

  const rankedBalls = rankBalls(
    [
      { shortName: 'RN', fps: 59.89, drops25: 0, cpuMsPerSec: 1369.5 },
      { shortName: 'Nitro', fps: 59.76, drops25: 0, cpuMsPerSec: 343.6 },
      { shortName: 'BN-O', fps: 59.78, drops25: 0, cpuMsPerSec: 339.6 },
      { shortName: 'BN-R', fps: 59.82, drops25: 0, cpuMsPerSec: 340.5 },
    ],
    60,
  );
  assert.deepEqual(
    rankedBalls.map((x) => x.shortName),
    ['BN-O', 'BN-R', 'Nitro', 'RN'],
  );

  const rankedCapacity = rankBallsCapacity(
    {
      100: [
        {
          id: 'bakenative-react',
          shortName: 'BN-R',
          fps: 59.9,
          rafPerSec: 60,
          renderedBalls: 100,
          movedBalls: 100,
          drops25: 0,
          cpuMsPerSec: 150,
        },
        {
          id: 'nitro-ui',
          shortName: 'Nitro',
          fps: 59.8,
          rafPerSec: 60,
          renderedBalls: 100,
          movedBalls: 100,
          drops25: 0,
          cpuMsPerSec: 130,
        },
        {
          id: 'react-native',
          shortName: 'RN',
          fps: 59.8,
          stalledJs: true,
          renderedBalls: 100,
          movedBalls: 0,
          drops25: 0,
          cpuMsPerSec: 1300,
        },
      ],
      1000: [
        {
          id: 'bakenative-react',
          shortName: 'BN-R',
          fps: 59.8,
          rafPerSec: 60,
          renderedBalls: 1000,
          movedBalls: 1000,
          drops25: 0,
          cpuMsPerSec: 310,
        },
        {
          id: 'nitro-ui',
          shortName: 'Nitro',
          fps: 59.7,
          rafPerSec: 45,
          renderedBalls: 1000,
          movedBalls: 1000,
          drops25: 0,
          cpuMsPerSec: 340,
        },
        {
          id: 'react-native',
          shortName: 'RN',
          fps: 59.8,
          stalledJs: true,
          renderedBalls: 1000,
          movedBalls: 0,
          drops25: 0,
          cpuMsPerSec: 1380,
        },
      ],
    },
    60,
  );
  assert.deepEqual(
    rankedCapacity.map((x) => [x.shortName, x.sustainedBalls]),
    [
      ['BN-R', 1000],
      ['Nitro', 100],
      ['RN', 0],
    ],
  );
  // One trial missed display FPS, the other missed rAF. Neither passed even though both medians do.
  const splitFailure = { fps: 58, rafPerSec: 58, renderedBalls: 100, movedBalls: 100, drops25: 0 };
  assert.equal(isBallCountSustained(splitFailure, 100, 60), true);
  assert.equal(isBallCountSustained({ ...splitFailure, sustained: false }, 100, 60), false);
  assert.equal(
    isBallCountSustained({ fps: 60, rafPerSec: 60, renderedBalls: 100, movedBalls: 10, drops25: 0 }, 100, 60),
    false,
  );
  assert.equal(
    isBallCountSustained({ fps: 60, rafPerSec: 60, renderedBalls: 0, movedBalls: 0, drops25: 0 }, 100, 60),
    false,
  );
  assert.equal(
    recommendedBallsVideoCount(
      {
        100: [{ id: 'a', shortName: 'A', fps: 60, rafPerSec: 60, drops25: 0, cpuMsPerSec: 100 }],
        1000: [{ id: 'a', shortName: 'A', fps: 40, rafPerSec: 40, drops25: 10, cpuMsPerSec: 500 }],
      },
      60,
    ),
    100,
  );
  assert.equal(comparisonGap('B', 'ios', { sustainedBalls: 1500 }, { sustainedBalls: 1000 }).close, false);
  assert.equal(comparisonGap('B', 'android', { sustainedBalls: 500 }, { sustainedBalls: 500 }).close, true);

  const rankedCold = rankColdStart([
    { shortName: 'Nitro', firstContentMs: 151.68, memAtFirstMb: 30.7 },
    { shortName: 'BN-R', firstContentMs: 108.14, memAtFirstMb: 14.5 },
    { shortName: 'RN', firstContentMs: 131.94, memAtFirstMb: 26.1 },
    { shortName: 'BN-O', firstContentMs: 129.42, memAtFirstMb: 15.9 },
  ]);
  assert.deepEqual(
    rankedCold.map((x) => x.shortName),
    ['BN-R', 'BN-O', 'RN', 'Nitro'],
  );

  const data = JSON.parse(readFileSync(LATEST_JSON, 'utf8'));
  const comparison = renderComparisonMdx(data);
  assert.match(comparison, /title: Performance comparison/);
  const example = structuredClone(data.devices.iphone12);
  const qrl = example.E.large20.find((r) => r.id === 'bakenative-octane');
  Object.assign(qrl, { firstContentMs: 10, firstSuccessfulInteractionMs: 20, firstTapLatencyMs: 7 });
  assert.match(renderLaunchTable(example), /Octane \+ QRL \| 10.00 ms \| \*\*20.00 ms\*\* \| 7.00 ms/);
  example.A.coinlist20hz = [{ shortName: 'Example', fps: 89.9, drops16: 6, drops25: 0 }];
  assert.match(renderScrollTable(example), /Example \| 89.90 \| 6 \| 0 \|/);
  assert.match(comparison, /<CoinListChart/);
  assert.match(comparison, /<BallsScalingChart/);
  assert.match(comparison, /<ColdStartChart/);
  assert.match(comparison, /<FirstInteractionChart/);
  assert.match(comparison, /<Large20Chart/);
  assert.match(comparison, /<ResumabilityChart/);
  assert.match(comparison, /\/benchmarks\/traces\/index\.json/);
  assert.doesNotMatch(comparison, /frame\.baked|viewsCreatedOnAdopt|\bOTA\b|## Approach/);

  const bytecode = structuredClone(data);
  const arm = bytecode.resumability.arms.find((r) => r.id === 'octane-20screen-resumable-qrl');
  Object.assign(arm, { bootHbcBytes: 2048, loadedChunksBytes: 3072, lazyChunksBytes: 8192 });
  assert.match(
    renderComparisonMdx(bytecode),
    /2\.0 KiB at boot and 3\.0 KiB total by the first tap\*\* from a 10\.0 KiB/,
  );

  const rankedInter = rankFirstInteraction([
    { shortName: 'Dropped', earlyTapSuccessRate: 60, firstSuccessfulInteractionMs: 100 },
    { shortName: 'Slow', earlyTapSuccessRate: 100, firstSuccessfulInteractionMs: 130 },
    { shortName: 'Fast', earlyTapSuccessRate: 100, firstSuccessfulInteractionMs: 112 },
  ]);
  assert.deepEqual(
    rankedInter.map((x) => x.shortName),
    ['Fast', 'Slow', 'Dropped'],
  );

  const rankedRes = rankResumability([
    {
      id: 'mono',
      bootHbcBytes: 1_900_000,
      loadedChunksBytes: 1_900_000,
      median: { jsReadyMs: 40, interactionMs: 0.2 },
    },
    { id: 'qrl', bootHbcBytes: 6_000, loadedChunksBytes: 7_000, median: { jsReadyMs: 3.5, interactionMs: 0.1 } },
  ]);
  assert.deepEqual(
    rankedRes.map((x) => x.id),
    ['qrl', 'mono'],
  );

  const exported = publicMeasurements(data);
  const orders = (input) => benchmarkCases(input).map(({ ranked }) => ranked.map((r) => r.id));
  assert.deepEqual(orders(exported), orders(data));
  for (const [key, dev] of Object.entries<any>(data.devices)) {
    assert.deepEqual(
      exported.devices[key].A?.coinlist20hz.map((row) => row.rawRuns?.map((run) => run.fps)),
      dev.A?.coinlist20hz?.map((row) => row.rawRuns?.map((run) => run.fps)),
    );
  }
  const missingReadiness = structuredClone(data);
  for (const dev of Object.values<any>(missingReadiness.devices)) {
    for (const row of dev.C?.norrow ?? []) delete row.interactiveMs;
  }
  assert.match(renderComparisonMdx(missingReadiness), /\| \d+\.\d+ ms \| Not measured \|/);
  assert.match(comparison, /\[measurement data\]\(\/benchmarks\/measurements\.json\)/);
  const fast = { rafPerSec: 63 };
  const slow = { rafPerSec: 61 };
  assert.equal(comparisonGap('B', 'android', fast, slow).close, true);
  assert.equal(comparisonGap('B', 'android', slow, fast).close, true);
  assert.equal(comparisonGap('B', 'android', fast, { rafPerSec: 60 }).close, false);

  // Landing page sync: every card, LaunchReplay, NorrowDemos, and AgentLoopShowcase derives from latest.json.
  const landing = buildLandingBenchmarks(data);
  assert.equal(landing.updatedAt, data.updatedAt);
  assert.equal(landing.cards.length, 4);
  for (const card of landing.cards) {
    for (let i = 1; i < card.rows.length; i++) {
      assert.ok(
        card.rows[i - 1].value <= card.rows[i].value,
        `landing card ${card.id} must stay sorted ascending: ${card.rows.map((r) => `${r.id}=${r.value}`).join(', ')}`,
      );
    }
  }
  const iosNorrowBest = rankColdStart(data.devices.iphone12.C.norrow).find(isBakeNativeRow);
  const iosNorrowRn = data.devices.iphone12.C.norrow.find((r) => r.id === 'react-native');
  assert.equal(landing.launchReplay.warm.firstContentMs, Number(iosNorrowBest.firstContentMs.toFixed(1)));
  assert.equal(landing.launchReplay.warm.hydratedMs, Number(iosNorrowBest.interactiveMs.toFixed(1)));
  assert.equal(landing.launchReplay.cold.firstContentMs, Number(iosNorrowRn.firstContentMs.toFixed(1)));
  assert.equal(landing.norrowDemos.length, 2);
  assert.match(landing.norrowDemos[0].label, /0\.302 s/);
  assert.match(landing.norrowDemos[1].label, /0\.300 s/);
  // Nitro UI results belong to the comparison page only; the landing page never names them.
  assert.ok(JSON.stringify(data).includes('nitro-ui'), 'selftest data must include Nitro UI rows');
  assert.doesNotMatch(JSON.stringify(landing), /nitro/i);

  // Mutated synthetic dataset: flipped rankings, non-zero drops, and renamed device keys must stay synced.
  const mutated = structuredClone(data);
  mutated.updatedAt = '2027-01-15';
  mutated.devices = {
    iphone16: {
      ...mutated.devices.iphone12,
      name: 'Apple iPhone 16',
      os: 'iOS 27.0, arm64 Release',
      refreshHz: 120,
      A: {
        coinlist20hz: mutated.devices.iphone12.A.coinlist20hz.map((r) =>
          r.id === 'bakenative-react'
            ? { ...r, fps: 119.8, cpuMsPerSec: 180, drops25: 2 }
            : { ...r, fps: 119.9, drops25: 0 },
        ),
      },
      C: {
        norrow: mutated.devices.iphone12.C.norrow.map((r) =>
          r.id === 'bakenative-react' ? { ...r, firstContentMs: 62.4, interactiveMs: 74.2, totalViews: 132 } : r,
        ),
      },
    },
    pixel10: {
      ...mutated.devices.galaxyA18,
      name: 'Google Pixel 10',
      os: 'Android 18, arm64-v8a Release',
      refreshHz: 120,
      A: {
        coinlist20hz: mutated.devices.galaxyA18.A.coinlist20hz.map((r) =>
          r.id === 'bakenative-octane' ? { ...r, fps: 119.5, memEndMb: 92.4 } : { ...r, fps: 119.4 },
        ),
      },
      C: {
        norrow: mutated.devices.galaxyA18.C.norrow.map((r) =>
          r.id === 'bakenative-react' ? { ...r, firstContentMs: 141 } : r,
        ),
      },
    },
  };
  const mutatedLanding = buildLandingBenchmarks(mutated);
  assert.equal(mutatedLanding.updatedAt, '2027-01-15');
  assert.equal(mutatedLanding.devicesSummary, 'iPhone 16 and Google Pixel 10');
  const androidColdCard = mutatedLanding.cards.find((c) => c.id === 'norrow-cold-start-android');
  assert.equal(androidColdCard.title, 'Norrow cold start · Android 18');
  assert.equal(androidColdCard.sub, 'Google Pixel 10 · first content');
  assert.equal(androidColdCard.rows[0].id, 'bakenative-react');
  const iosCpuCard = mutatedLanding.cards.find((c) => c.id === 'coinlist-cpu-ios');
  assert.equal(iosCpuCard.title, '5,000-coin 20 Hz CPU @ 120 FPS');
  assert.doesNotMatch(iosCpuCard.sub, /0 drops/);
  assert.equal(iosCpuCard.rows[0].id, 'bakenative-react');
  const androidMemCard = mutatedLanding.cards.find((c) => c.id === 'coinlist-memory-android');
  assert.equal(androidMemCard.title, '5,000-coin 20 Hz memory @ 120 FPS');
  assert.equal(androidMemCard.rows[0].id, 'bakenative-octane');
  assert.equal(mutatedLanding.launchReplay.deviceLabel, 'iPhone 16');
  assert.equal(mutatedLanding.launchReplay.warm.firstContentMs, 62.4);
  assert.equal(mutatedLanding.launchReplay.warm.matchedViews, 132);
  assert.doesNotMatch(JSON.stringify(mutatedLanding), /nitro/i);
  // With React Native missing, the cold side of the replay must not fall back to Nitro UI.
  const noRn = structuredClone(data);
  noRn.devices.iphone12.C.norrow = noRn.devices.iphone12.C.norrow.filter((r) => r.id !== 'react-native');
  assert.doesNotMatch(JSON.stringify(buildLandingBenchmarks(noRn)), /nitro/i);

  console.log('render-results selftest passed');
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--selftest')) {
    runSelftest();
  } else {
    const res = renderAll({ check: args.has('--check') });
    if (args.has('--check')) {
      console.log('render-results: docs and public verification files match their sources');
    } else {
      console.log(`render-results: updated ${res.files.length} files from benchmarks/results/latest.json`);
    }
  }
}
