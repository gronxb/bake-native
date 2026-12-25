#!/usr/bin/env node
// Collects every parity5 cell report (.e2e/parity5/<target>/<cell>/report.json) into
// .e2e/parity5/summary.md + summary.json: the matrix, the self-test, the platform UI checks and
// a Linear-ready list of differences (selector, property, platform, Chromium value vs ours),
// grouped across cells. Only causes are listed: nodes that moved only because an ancestor or an
// earlier sibling did are counted as cascades, boxes that grew only because a child did are
// marked as containing one.
import { isRectDifference } from './control-boxes.ts';
import { cellOutcome } from './measurements.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { geometryOutcome, geometrySection } from './geometry-outcome.ts';
import { DESKTOP_VS_ANDROID } from './reference-raster.ts';
import { pruneCellArtifacts, saveSweepArtifacts } from './sweep-artifacts.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../.e2e/parity5');
mkdirSync(root, { recursive: true });
const reports = [];
for (const t of readdirSync(root)) {
  if (!existsSync(join(root, t)) || t.includes('.') || t === 'headless') continue;
  for (const c of readdirSync(join(root, t))) {
    const f = join(root, t, c, 'report.json');
    if (existsSync(f)) reports.push({ target: t, dir: join(root, t, c), ...JSON.parse(readFileSync(f, 'utf8')) });
  }
}
// --recompare: re-run the comparison of every cell from its stored dumps (native JSON, Chromium
// JSON, PNGs) with the current compare.ts, without devices.
if (process.argv.includes('--recompare')) {
  const { PIXEL_TOLERANCES, compareFlicker, comparePixelsAttributed, controlShift, describe, platformMasks } =
    await import('./compare.ts');
  const { caughtBy, strip, variantOf } = await import('./cell.ts');
  const { judgeStoredBoxes } = await import('./stored-cell.ts');
  for (const r of reports.filter((x) => x.structure)) {
    const f = (n) => join(r.dir, n);
    const v = variantOf(r.variant);
    const { tree } = JSON.parse(readFileSync(f(`${r.platform}.json`), 'utf8'));
    const web = JSON.parse(readFileSync(f('chromium.json'), 'utf8'));
    // A variant's own @font-face families (font-face) are expected faces, as in cell.ts.
    const { native, tr, geometry } = judgeStoredBoxes(tree, web, {
      scale: r.scale,
      fonts: v.fonts,
      platform: r.platform,
    });
    // Content a platform control moved, judged where native drew it (as cell.ts).
    const shift = (n) =>
      controlShift(
        f(`${r.platform}-${n}.png`),
        native,
        web,
        tr,
        r.scale,
        f(`${r.platform}-${n}-aligned.png`),
        f('chromium.png'),
      );
    const hydrated = shift('hydrated');
    const judged = hydrated?.tree ?? native;
    const masks = platformMasks(judged, hydrated?.masks ?? [], r.platform, web);
    const px = comparePixelsAttributed(
      hydrated?.png ?? f(`${r.platform}-hydrated.png`),
      f('chromium.png'),
      f('diff-hydrated.png'),
      r.scale,
      judged,
      web,
      masks,
      PIXEL_TOLERANCES,
      null,
      { platformUI: v.platformUI },
    );
    const snapShift = existsSync(f(`${r.platform}-snapshot.png`)) ? shift('snapshot') : null;
    const snap = existsSync(f(`${r.platform}-snapshot.png`))
      ? comparePixelsAttributed(
          snapShift?.png ?? f(`${r.platform}-snapshot.png`),
          f('chromium.png'),
          f('diff-snapshot.png'),
          r.scale,
          judged,
          web,
          masks,
          PIXEL_TOLERANCES,
          null,
          { platformUI: v.platformUI },
        )
      : null;
    const keep = (r.failures ?? []).filter(
      (x) =>
        !/^(structure:|pixels|font fallback|snapshot frame ≠|controlShift copied |snapshot: controlShift copied )/.test(
          x,
        ),
    );
    const add = [];
    if (hydrated && !hydrated.ok && hydrated.reason) add.push(hydrated.reason);
    if (snapShift && !snapShift.ok && snapShift.reason) add.push(`snapshot: ${snapShift.reason}`);
    r.flicker = snap
      ? compareFlicker(
          f(`${r.platform}-snapshot.png`),
          f(`${r.platform}-hydrated.png`),
          f('diff-snapshot-vs-hydrated.png'),
          r.scale,
          web,
        )
      : null;
    if (r.flicker && !r.flicker.ok)
      add.push(
        `snapshot frame ≠ hydrated screen (flicker): ${r.flicker.diffPixels} px` +
          `${r.flicker.worstTile ? `, worst tile ${(r.flicker.worstTile.ratio * 100).toFixed(1)}%` : ''}; most in ${r.flicker.nodesHit
            .slice(0, 2)
            .map((n) => n.sel)
            .join(', ')}`,
      );
    if (tr.fonts.length)
      add.push(
        `font fallback (cell invalid): ${tr.fonts
          .slice(0, 3)
          .map((x) => `${x.sel} ${x.side} ${x.font}`)
          .join('; ')}`,
      );
    if (!tr.ok) add.push(...describe(tr).map((l) => `structure: ${l}`));
    if (!px.ok)
      add.push(
        px.reason
          ? `pixels (hydrated): ${px.reason}`
          : `pixels (hydrated): ${(px.diffRatio * 100).toFixed(3)}% differ; most in ${px.nodesHit
              .slice(0, 3)
              .map((n) => `${n.sel} (${n.px} px)`)
              .join(', ')}`,
      );
    if (snap && !snap.ok)
      add.push(
        snap.reason
          ? `pixels (snapshot frame): ${snap.reason}`
          : `pixels (snapshot frame): ${(snap.diffRatio * 100).toFixed(3)}% differ; most in ${snap.nodesHit
              .slice(0, 2)
              .map((n) => n.sel)
              .join(', ')}`,
      );
    r.geometry = geometry;
    r.structure = {
      ok: tr.ok && r.geometry.ok,
      different: tr.different || !r.geometry.ok,
      notCompared: tr.notCompared,
      linesNotCompared: tr.linesNotCompared,
      weightsNotCompared: tr.weightsNotCompared,
      textCoverage: tr.textCoverage,
      compared: tr.compared,
      cascades: tr.cascades,
      documentDelta: tr.documentDelta,
      shape: tr.shape,
      notShown: tr.notShown,
      notOnNative: tr.notOnNative,
      emptyBoxes: tr.emptyBoxes,
      openPlaces: tr.openPlaces,
      rects: tr.rects,
      paint: tr.paint,
      fonts: tr.fonts,
    };
    r.pixels = { hydrated: strip(px), snapshot: snap && strip(snap) };
    r.masks = masks;
    if (hydrated) {
      r.platformControl = {
        ...(r.platformControl ?? {}),
        copiedHeight: hydrated.copiedHeight,
        copiedPixels: hydrated.copiedPixels,
        copiedContentPixels: hydrated.copiedContentPixels,
        copiedBand: hydrated.copiedBand,
        copiedOk: hydrated.ok,
      };
    }
    if (r.mutation) {
      r.caught = r.mutation
        .filter((e) => !e.scheme || e.scheme === r.scheme)
        .map((e) => ({ ...e, caught: caughtBy(e, tr, px) }));
      const missed = r.caught.filter((c) => !c.caught);
      r.selftest = missed.length
        ? 'NOT CAUGHT: ' + missed.map((m) => m.what).join(', ')
        : 'all injected differences caught';
    }
    if (r.platformUI) {
      const { platformChecks } = await import('./platform.ts');
      const dump = JSON.parse(readFileSync(f(`${r.platform}.json`), 'utf8'));
      // iOS: the whole screen; Android: the whole view (bar included, `window` = its size).
      const screen =
        r.platform === 'ios'
          ? f('screen.png')
          : r.platform === 'android'
            ? f('raw/hydrated-screen.png')
            : f('raw/hydrated.png');
      const pu = platformChecks({
        platform: r.platform,
        device: r.device,
        variant: r.variant,
        cell: r.cell,
        dir: r.dir,
        screen,
        dump: r.platform === 'ios' || r.platform === 'android' ? dump : { ...dump, window: dump.viewport },
      });
      // A baseline recorded by this very run stays "recorded".
      if (r.platformUI.baseline?.status === 'recorded' && pu.baseline) {
        pu.baseline.status = 'recorded';
        pu.checks = pu.checks.map((c) =>
          c.name.includes('baseline') ? { name: 'baseline', pass: null, detail: `recorded ${pu.baseline.path}` } : c,
        );
        pu.failures = pu.failures.filter((x) => !x.includes('baseline'));
      }
      for (const x of r.failures ?? []) if (x.startsWith('platform UI:')) keep.splice(keep.indexOf(x), 1);
      keep.push(...pu.failures);
      r.platformUI = pu;
    }
    r.failures = [...keep, ...add];
    const { target, dir, ...rest } = r;
    writeFileSync(f('report.json'), JSON.stringify(rest, null, 2));
  }
}
const fmt = (v) => (Array.isArray(v) ? `[${v.map((x) => +(+x).toFixed(2)).join(', ')}]` : String(v));
const short = (sel) => (sel ?? '').replace(/^#root > /, '').replace(/:nth-child\(1\)/g, '');
const cellOf = (r) => r.cell ?? '';
const isMut = (r) => (r.variant ?? '').includes('+');

// Linear-ready differences, grouped by (platform, selector without :nth-child, property, hint):
// the same rule hit in every row of a list is one difference with an instance count; the values
// shown are the first instance's.
const groups = new Map();
const norm = (sel) => short(sel).replace(/:nth-child\(\d+\)/g, '');
const add = (r, kind, sel, prop, ours, chromium, extra = {}) => {
  const key = [r.target, norm(sel), prop, extra.hint ?? ''].join('|');
  const g = groups.get(key) ?? {
    platform: r.target,
    kind,
    sel,
    prop,
    ours,
    chromium,
    cells: [],
    instances: 0,
    ...extra,
  };
  if (!g.cells.includes(cellOf(r))) g.cells.push(cellOf(r));
  g.instances++;
  groups.set(key, g);
};
for (const r of reports.filter((x) => !isMut(x) && x.structure)) {
  for (const s of r.structure.shape)
    add(
      r,
      'shape',
      s.sel ?? s.path,
      s.kind + (s.subtree ? ` (subtree of ${s.subtree} nodes)` : ''),
      s.native ?? '—',
      s.web ?? '—',
    );
  for (const x of r.structure.rects.filter((y) => !y.contains && isRectDifference(y))) {
    const lh =
      x.lineHeight?.[0] === 'normal' && x.lineHeight?.[1] === 'normal' && x.props.includes('height')
        ? 'line-height: normal'
        : x.positionOnly
          ? 'position only (a sibling or the parent changed size)'
          : '';
    add(r, 'rect', x.sel, x.props.join('/'), x.native, x.web, { hint: lh, text: x.text });
  }
  for (const x of r.structure.paint) add(r, 'paint', x.sel, x.prop, x.native, x.web, { text: x.text });
  for (const x of r.structure.fonts) add(r, 'font', x.sel, `font (${x.side})`, x.font, 'Bake Parity Sans');
}
// Platform controls at their platform size, and boxes sized around them (by design).
const platformSized = new Map();
for (const r of reports.filter((x) => !isMut(x) && x.structure)) {
  for (const x of r.structure.rects.filter((y) => !isRectDifference(y))) {
    const key = [r.platform, x.sel, x.props.join('/')].join('|');
    const g = platformSized.get(key) ?? {
      platform: r.platform,
      sel: x.sel,
      prop: x.props.join('/'),
      ours: x.native,
      chromium: x.web,
      control: x.platform,
      cells: [],
    };
    g.cells.push(cellOf(r));
    platformSized.set(key, g);
  }
}
// Pixel-only cells (structure and paint agree, pixels do not): where the pixels differ.
const pixelOnly = reports.filter((r) => !isMut(r) && r.structure?.ok && r.pixels?.hydrated && !r.pixels.hydrated.ok);

const rank = (g) => (g.hint?.startsWith('position only') ? 1 : 0);
const list = [...groups.values()].sort(
  (a, b) => rank(a) - rank(b) || b.cells.length - a.cells.length || a.platform.localeCompare(b.platform),
);
const byTarget = new Map();
for (const r of reports) {
  const k = r.target;
  const t = byTarget.get(k) ?? {
    cells: 0,
    structureOk: 0,
    pixelsOk: 0,
    snapshotOk: 0,
    snapshot: 0,
    invalid: 0,
    errors: 0,
    notCompared: 0,
    linesNotCompared: 0,
    weightsNotCompared: 0,
    boxesOver: 0,
    boxesUnder: 0,
    clipped: 0,
    outside: 0,
    outsidePicture: 0,
    hidden: 0,
    failed: 0,
    unmeasuredOnly: 0,
    mutated: 0,
    caught: 0,
    refInk: 0,
    refInkOnly: 0,
  };
  t.cells++;
  if (r.structure?.notCompared?.length) {
    t.notCompared++;
    process.exitCode = 1;
  }
  if (r.structure?.linesNotCompared?.length) t.linesNotCompared++;
  if (r.structure?.weightsNotCompared?.length) t.weightsNotCompared++;
  for (const kind of ['clipped', 'outside', 'outsidePicture', 'hidden'])
    t[kind] += r.structure?.textCoverage?.[kind].length ?? 0;
  t.boxesOver += r.geometry?.boxes?.over.length ?? 0;
  t.boxesUnder += r.geometry?.boxes?.under.length ?? 0;
  if (!r.structure) t.errors++;
  else if (isMut(r)) {
    t.mutated++;
    if (r.selftest?.startsWith('all')) t.caught++;
  } else {
    const outcome = cellOutcome(
      r.structure,
      !r.pixels.hydrated.ok ||
        r.pixels.snapshot?.ok === false ||
        r.failures?.some((f) => !f.startsWith('structure: not compared, measure again')),
    );
    if (outcome.failed) t.failed++;
    else if (outcome.notCompared) t.unmeasuredOnly++;
    if (r.structure.ok) t.structureOk++;
    if (r.pixels.hydrated.ok) t.pixelsOk++;
    if (r.pixels.snapshot) {
      t.snapshot++;
      if (r.pixels.snapshot.ok) t.snapshotOk++;
    }
    if (r.structure.fonts.length) t.invalid++;
    // Text ink against a reference another OS rasterized (reference-raster.ts): named, still failing.
    const ref = r.classified?.[DESKTOP_VS_ANDROID];
    if (ref) {
      t.refInk++;
      if (ref.onlyTextAndPixels) t.refInkOnly++;
    }
  }
  byTarget.set(k, t);
}

const md = [];
md.push('# parity5: native vs Chromium', '');
const engines = [...new Set(reports.map((r) => r.engine).filter(Boolean))];
const oses = [
  ...new Set(
    reports.map((r) => `${r.platform} ${r.device ?? ''} ${r.os ?? ''} ${r.configuration ?? ''}`.trim()).filter(Boolean),
  ),
];
md.push(`Reference: ${engines.join(', ')}. Native: ${oses.join('; ')}.`, '');
md.push(
  '| target | cells | structure = Chromium | pixels = Chromium (hydrated) | snapshot frame pixels | font fallback | errors | failed | not compared, measure again | lines not compared | weight not compared | boxes off by more than 0.5 px / by less | texts not drawn: clipped / outside the picture | texts without pixels: outside the picture / hidden in Chromium | self-test cells caught | text ink vs a desktop raster (cells / nothing else) |',
);
md.push(
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
);
for (const [k, t] of byTarget) {
  const n = t.cells - t.mutated - t.errors;
  md.push(
    `| ${k} | ${t.cells} | ${t.structureOk}/${n} | ${t.pixelsOk}/${n} | ${t.snapshot ? `${t.snapshotOk}/${t.snapshot}` : '—'} | ${t.invalid} | ${t.errors} | ${t.failed} | ${t.notCompared} | ${t.linesNotCompared} | ${t.weightsNotCompared} | ${t.boxesOver} / ${t.boxesUnder} | ${t.clipped} / ${t.outside} | ${t.outsidePicture} / ${t.hidden} | ${t.caught}/${t.mutated} | ${t.refInk ? `${t.refInk} / ${t.refInkOnly}` : '—'} |`,
  );
}
// The web leg (web-cells.ts): the reference itself, deterministic and on the test face.
const webLeg = join(here, '../.e2e/parity5-web/summary.json');
if (existsSync(webLeg)) {
  const w = JSON.parse(readFileSync(webLeg, 'utf8'));
  md.push(
    '',
    `Web leg (the reference itself, web-cells.ts): ${w.ok}/${w.total} cells deterministic over two launches, on the test face, without page errors.`,
  );
  for (const x of w.results.filter((c) => !c.ok).slice(0, 20)) md.push(`- web ${x.cell}: ${x.failures.join('; ')}`);
}
md.push('', '## Self-test (injected on native only)', '');
for (const r of reports.filter(isMut)) {
  md.push(
    `- ${r.target} ${cellOf(r)}: ${r.selftest ?? r.failures?.[0] ?? '?'} — ` +
      (r.caught ?? []).map((c) => `${c.what} @${c.selector} ${c.caught ? '✓' : '✗'}`).join(', '),
  );
}
const unseen = reports.filter((r) => Object.values(r.structure?.textCoverage ?? {}).some((paths) => paths.length));
md.push('', `## Texts that no pixel shows (${unseen.length} cells)`, '');
md.push('Clipped: Chromium hides the text too. Outside the picture is no proof that a text is right.', '');
md.push(
  '| cell | not drawn, clipped | not drawn, outside the picture | all texts outside the picture | all texts hidden in Chromium |',
);
md.push('| --- | ---: | ---: | ---: | ---: |');
for (const r of unseen) {
  const { clipped, outside, outsidePicture, hidden } = r.structure.textCoverage;
  md.push(
    `| ${r.target} ${cellOf(r)} | ${clipped.length} | ${outside.length} | ${outsidePicture.length} | ${hidden.length} |`,
  );
}
const geometryCells = reports
  .filter((r) => !isMut(r))
  .map((r) => ({ target: r.target, cell: cellOf(r), ...geometryOutcome(r) }));
const geometry = geometrySection(geometryCells);
md.push('', ...geometry.summary, '', ...geometry.cells);
const offCells = reports.filter((r) => !isMut(r) && r.geometry?.boxes && !r.geometry.ok);
md.push('', `## Boxes that are not exactly Chromium's (${offCells.length} cells)`, '');
md.push('Both numbers fail the cell. A box off by more than 0.5 px blocks closing its issue.', '');
md.push('| cell | off by more than 0.5 px | off by less |', '| --- | ---: | ---: |');
for (const r of offCells)
  md.push(`| ${r.target} ${cellOf(r)} | ${r.geometry.boxes.over.length} | ${r.geometry.boxes.under.length} |`);
const placed = reports.filter((r) => r.structure?.emptyBoxes?.length || r.structure?.openPlaces?.length);
md.push('', `## Control boxes whose place is not fully compared (${placed.length} cells)`, '');
for (const r of placed) {
  const { emptyBoxes, openPlaces } = r.structure;
  if (emptyBoxes?.length)
    md.push(`- ${r.target} ${cellOf(r)}: Chromium displays no such box: ${emptyBoxes.join(', ')}`);
  if (openPlaces?.length)
    md.push(`- ${r.target} ${cellOf(r)}: Chromium's side does not say where: ${openPlaces.join('; ')}`);
}
md.push('', '## Platform UI (masked across platforms, checked per device)', '');
for (const r of reports.filter((x) => x.platformUI?.checks?.length)) {
  md.push(
    `- ${r.target} ${cellOf(r)}: ` +
      r.platformUI.checks
        .map(
          (c) =>
            `${c.name} ${c.pass === null ? '(recorded)' : c.pass ? '✓' : '✗'}${c.pass === false ? ` (${c.detail})` : ''}`,
        )
        .join('; '),
  );
}
md.push('', `## Differences (${list.length}, Linear-ready)`, '');
md.push('Each row is one cause; cells lists where it appeared (variant-scheme-size).', '');
md.push(
  '| # | platform | selector | property | Chromium | ours | hint | instances | cells |',
  '| ---: | --- | --- | --- | --- | --- | --- | ---: | --- |',
);
list.forEach((g, i) => {
  const cells = g.cells.length > 4 ? `${g.cells.slice(0, 4).join(', ')} +${g.cells.length - 4}` : g.cells.join(', ');
  md.push(
    `| ${i + 1} | ${g.platform} | \`${norm(g.sel) || g.sel}\`${g.text ? ` "${g.text.slice(0, 24)}"` : ''} | ${g.prop} | ${fmt(g.chromium)} | ${fmt(g.ours)} | ${g.hint ?? ''} | ${g.instances} | ${cells} |`,
  );
});
// Snapshot frame → hydrated (iOS) and the in-process adoption check, per variant.
const flick = new Map();
for (const r of reports.filter((x) => !isMut(x) && (x.flicker || x.adoptionCheck))) {
  const k = `${r.target} ${r.variant}`;
  const g = flick.get(k) ?? {
    cells: 0,
    flickerCells: 0,
    maxPx: 0,
    nodes: new Set(),
    adoption: new Set(),
    adoptionCells: 0,
  };
  g.cells++;
  if (r.flicker && !r.flicker.ok) {
    g.flickerCells++;
    g.maxPx = Math.max(g.maxPx, r.flicker.diffPixels);
    r.flicker.nodesHit.slice(0, 2).forEach((n) => g.nodes.add(short(n.sel)));
  }
  if (r.adoptionCheck?.count > 0) {
    g.adoptionCells++;
    g.adoption.add(`${r.adoptionCheck.count}× first: ${r.adoptionCheck.first}`);
  }
  flick.set(k, g);
}
md.push('', '## Snapshot frame → hydrated (flicker) and the adoption check', '');
md.push(
  '| target / variant | cells | snapshot ≠ hydrated | max px | where | adoption check differences |',
  '| --- | ---: | ---: | ---: | --- | --- |',
);
for (const [k, g] of flick) {
  md.push(
    `| ${k} | ${g.cells} | ${g.flickerCells} | ${g.maxPx} | ${[...g.nodes]
      .slice(0, 2)
      .map((x) => `\`${x}\``)
      .join(
        ', ',
      )} | ${g.adoptionCells ? `${g.adoptionCells} cell(s): ${[...g.adoption][0]}${g.flickerCells ? '' : ' (0 px on screen)'}` : '—'} |`,
  );
}
md.push('', `## Platform controls (${platformSized.size}: platform size by design, not counted as differences)`, '');
for (const g of platformSized.values())
  md.push(
    `- ${g.platform} \`${short(g.sel)}\` ${g.prop}: Chromium ${fmt(g.chromium)}, ours ${fmt(g.ours)}${g.control ? ' (the control)' : ' (sized around a control)'} — ${g.cells.length} cell(s)`,
  );
md.push('', `## Pixel-only differences (${pixelOnly.length} cells: same boxes and paint values, different pixels)`, '');
for (const r of pixelOnly) {
  const p = r.pixels.hydrated;
  md.push(
    `- ${r.target} ${cellOf(r)}: ${(p.diffRatio * 100).toFixed(2)}% (worst tile ${(p.worstTile.ratio * 100).toFixed(1)}%), most in ` +
      p.nodesHit
        .slice(0, 3)
        .map((n) => `\`${short(n.sel)}\` (${n.px} px)`)
        .join(', ') +
      ` → ${relative(join(here, '..'), join(r.dir, 'diff-hydrated.png'))}`,
  );
  // Text nodes outside the glyph anti-aliasing allowance (TEXT_AA in compare.ts).
  const t = p.text;
  if (t)
    md.push(
      `  - text: ${t.nodes.length - t.failures.length}/${t.nodes.length} nodes within the allowance` +
        (t.failures.length
          ? `; outside: ${t.failures
              .slice(0, 3)
              .map((x) => `\`${short(x.sel)}\` ${x.why.join('; ')}`)
              .join(', ')}`
          : ''),
    );
}
const errs = reports.filter((r) => !r.structure);
if (errs.length)
  md.push('', '## Cells that did not run', '', ...errs.map((r) => `- ${r.target} ${cellOf(r)}: ${r.failures?.[0]}`));
writeFileSync(join(root, 'summary.md'), md.join('\n') + '\n');
writeFileSync(
  join(root, 'summary.json'),
  JSON.stringify(
    {
      targets: Object.fromEntries(byTarget),
      geometry: { targets: geometry.targets, cells: geometryCells },
      differences: list,
      pixelOnly: pixelOnly.map((r) => ({ target: r.target, cell: cellOf(r), ...r.pixels.hydrated })),
    },
    null,
    2,
  ),
);
console.log(md.slice(0, 12).join('\n'));
console.log('\n' + geometry.summary.join('\n'));
console.log(`\n${list.length} differences → ${relative(process.cwd(), join(root, 'summary.md'))}`);

const archiveIdx = process.argv.indexOf('--archive');
const archiveArg =
  archiveIdx >= 0 ? process.argv[archiveIdx + 1] : process.env.PARITY5_ARCHIVE_DIR?.trim() || undefined;
if (archiveArg) {
  const archiveDir = resolve(archiveArg);
  const saved = saveSweepArtifacts(root, archiveDir);
  console.log(
    `saved re-judgeable sweep artifacts → ${archiveDir} ` +
      `(${saved.cells} cells, ${saved.dumpsSaved} dumps, ${saved.pngCellsSaved} PNG cells: ` +
      `${saved.maskedPassingSaved} masked passing + ${saved.failingSaved} failing)`,
  );
}
if (process.argv.includes('--prune') || process.env.PARITY5_PRUNE === '1') {
  for (const r of reports) pruneCellArtifacts(r.dir, r);
}
