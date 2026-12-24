import { validateTree } from './measurements.ts';
// One parity5 cell's verdict, shared by the iOS e2e test and the macOS runner: the native host's
// dumps (snapshot frame + post-hydration, each a viewport PNG; post-hydration also the laid-out
// tree, dumped twice) against Chromium at the same viewport / scale / scheme.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { chromiumArgs, chromiumSnap } from './web.ts';
import {
  OS_HEADER_PLATFORMS,
  PIXEL_TOLERANCES,
  TEXT_AA,
  compareFlicker,
  compareTrees,
  comparePixelsAttributed,
  controlShift,
  describe,
  platformMasks,
  platformRolesFor,
  sameGlyphBackground,
  scrollEdgeMask,
  snapEdge,
  textAA,
} from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { chromiumSide, frameworkFindings, frameworkStamp, inputFailures, sourceStamp } from './inputs.ts';
import { withoutRowsOutside } from './list-window.ts';
import { comparedInside } from './native-container.ts';
import { inPage, pairRows, windowAround, withUnseenBoxes } from './page-view.ts';
import { MUTATIONS, VARIANTS, out } from './variants.ts';

/** Web-only stand-ins for platform UI, hidden in the reference: the page under them is what is
 *  compared (the native bar is not part of the native viewport either). */
export const WEB_PLATFORM_CSS = {
  // @bake-native/octane/ui renders a sticky <header> approximation on the web.
  header: '#root > header[style*="z-index"] { display: none !important; }',
  // ... and the tab bar: @bake-native/octane/ui's TabBar draws a fixed bottom <nav role="tablist">
  // (.bake-ui-tabbar) with a spacer before it (.bake-ui-tabbar-space) that keeps the page clear of
  // it; the native page ends at the platform's bar instead, so both go.
  tabBar:
    '#root > header[style*="z-index"], #root > nav[role="tablist"], .bake-ui-tabbar, .bake-ui-tabbar-space { display: none !important; } body { padding-bottom: 0 !important; }',
};

/**
 * How the reference is rasterized for a target, beyond the shared viewport / scale / scheme /
 * sRGB: OS raster settings the page itself cannot express, matched to the target OS (the
 * README's "Reference conditions per target" table). Layout is never changed by these.
 *   ios  `-webkit-font-smoothing: antialiased`: iOS has no font smoothing (WebKit on iOS ignores
 *        the property and draws `auto` text unsmoothed, as CoreText in the host does), while
 *        Chromium on macOS dilates `auto` text (0.77-0.89 of its ink in the native host).
 */
export const REFERENCE_CSS = {
  ios: '*, *::before, *::after { -webkit-font-smoothing: antialiased !important; }',
  android: '*, *::before, *::after { -webkit-font-smoothing: antialiased !important; }',
};

/**
 * The system text size (including iOS Dynamic Type) in the reference. The
 * core scales the initial font size (`medium`, 16px) by it, as a browser's default font size
 * setting does (bake-css `clamp_font_scale`), so `rem` and `em` follow it and px lengths do not.
 * CDP `Page.setFontSizes` takes whole px only, so the reference gets
 * the same root size as a zero-specificity rule: a page that sets its own root size keeps it.
 * Not covered: font-size keywords below the root and `em` / `rem` in media queries (they use
 * Chromium's default size); no test page uses them at its viewport. Null at scale 1.
 */
export function rootFontCSS(fontScale) {
  if (!(fontScale > 0) || !Number.isFinite(fontScale) || Math.abs(fontScale - 1) < 1e-6) return null;
  const scale = Math.min(Math.max(fontScale, 0.5), 4); // bake-css FONT_SCALE_MIN / FONT_SCALE_MAX
  return `:where(html) { font-size: ${16 * scale}px; }`;
}

function dumpFontScale(platform: string, dump: { fontScale?: unknown }) {
  const { fontScale } = dump;
  if (platform === 'ios' && (typeof fontScale !== 'number' || !Number.isFinite(fontScale) || fontScale <= 0)) {
    throw new Error('iOS parity5 dump requires a finite, positive numeric fontScale');
  }
  return fontScale;
}

export function webPlatformCSS(platform: string, platformUI?: string) {
  if (!platformUI) return null;
  // Hide web header/tab-bar stand-ins only where the OS draws the bar (iOS and Android).
  // Desktop GPUI (macOS and Windows) draws <Header> itself in chrome.rs, so Chromium must keep
  // the web header visible for pixel and structural comparison.
  if (!OS_HEADER_PLATFORMS.has(String(platform).toLowerCase())) return null;
  return WEB_PLATFORM_CSS[platformUI] ?? null;
}

export function referenceCSS(platform: string, dump: { fontScale?: unknown }, platformUI?: string) {
  const fontScale = dumpFontScale(platform, dump);
  return [webPlatformCSS(platform, platformUI), REFERENCE_CSS[platform], rootFontCSS(fontScale)]
    .filter(Boolean)
    .join('\n');
}

export function variantOf(name) {
  const m = MUTATIONS[name];
  return { base: m ? m.base : name, mutation: m ?? null, ...VARIANTS[m ? m.base : name] };
}

// compareTrees and textAA project Chromium's untransformed edges onto device pixels.
// Give them the same paint coordinates on native, keeping the dump intact for exactGeometry.
export function paintTree(tree, scale) {
  const nodes = tree.nodes.map((node) => {
    if (node.transformed || !node.rect) return node;
    const [x, y, w, h] = node.rect;
    const left = snapEdge(x, scale);
    const top = snapEdge(y, scale);
    return { ...node, rect: [left, top, snapEdge(x + w, scale) - left, snapEdge(y + h, scale) - top] };
  });
  return { ...tree, nodes };
}

/**
 * @param {object} c
 * @param {string} c.dir        artifacts directory of the cell
 * @param {string} c.platform   ios | mac
 * @param {string} c.variant    variant name (maybe a mutated one)
 * @param {object} c.hydrated   { dump, png, dump2 }  post-hydration dumps (tree twice, 400 ms apart)
 * @param {object} [c.snapshot] { dump, png }        held snapshot frame (no tree)
 * @param {object} [c.meta]     extra fields for the report
 * @param {object} [c.innerScroll]  { data-testid: [x, y] } the native side scrolled to before
 *                                  `hydrated` (Chromium scrolls the same elements)
 */
export async function judge(c) {
  mkdirSync(c.dir, { recursive: true });
  const v = variantOf(c.variant);
  const failures = [],
    notes = [];
  const h = c.hydrated.dump;
  let tree = h.tree;
  // Always persist the native layout dump (and hydrated capture if present) up front so every cell
  // — passing, masked, or failing — stays re-judgeable even if a later step throws.
  if (h) writeFileSync(join(c.dir, `${c.platform}.json`), JSON.stringify(h, null, 2));
  if (c.hydrated.png && existsSync(c.hydrated.png))
    copyFileSync(c.hydrated.png, join(c.dir, `${c.platform}-hydrated.png`));
  const injectCSS = referenceCSS(c.platform, h, v.platformUI);
  if (c.hydrated.dump2) dumpFontScale(c.platform, c.hydrated.dump2);
  if (c.snapshot) dumpFontScale(c.platform, c.snapshot.dump);
  if (!tree) throw new Error(`no laid-out tree in the post-hydration dump (phase ${h.phase})`);
  // Determinism: the same tree twice.
  const t2 = c.hydrated.dump2?.tree;
  validateTree(tree, 'native');
  if (t2) validateTree(t2, 'second native');
  const deterministic = !t2 || JSON.stringify(t2.nodes) === JSON.stringify(tree.nodes);
  if (!deterministic)
    failures.push(
      'native tree changed between two dumps 400 ms apart (not deterministic: timer, animation or async load)',
    );
  // Chromium takes whole CSS px viewports: a fractional native height (bars of fractional
  // height) is rounded; the pixel diff crops to the common rows.
  const [width, height] = h.viewport.map(chromiumSide);
  if (h.viewport.some((x) => Math.abs(x - chromiumSide(x)) > 0.001))
    notes.push(`native viewport ${h.viewport.join('×')} rounded to ${width}×${height} for Chromium`);
  const scale = h.scale,
    scheme = h.colorScheme;
  if (
    c.expectViewport &&
    (Math.abs(width - c.expectViewport[0]) > 0.01 || Math.abs(height - c.expectViewport[1]) > 0.01)
  ) {
    failures.push(`viewport ${width}×${height}, the cell asked for ${c.expectViewport.join('×')} (window clamped?)`);
  }
  const webDir = join(out, 'variants', v.base, 'dist/web');
  if (!existsSync(webDir)) throw new Error(`${webDir} missing: run parity5/build.ts --targets web`);
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  // A Modal fills the window, also around a root that is smaller: Chromium gets that window too.
  const around = windowAround(h, tree.nodes);
  if (around)
    notes.push(`a Modal fills the window ${around.window.join('×')}, the root is at ${around.root.join(', ')}`);
  const snapOptions = {
    webDir,
    width,
    height,
    scale,
    scheme,
    json: join(c.dir, 'chromium.json'),
    png: join(c.dir, 'chromium.png'),
    pngNoText: join(c.dir, 'chromium-notext.png'),
    readyText: v.readyText,
    innerScroll: c.innerScroll,
    actions: c.actions,
    injectCSS,
    target: c.platform,
  };
  let web,
    nativePage,
    rowsOutside = [];
  // `c.reference(options)`: a second Chromium (the Android WebView) whose glyph raster judges
  // the text ink alone (webview.json / .png / -notext.png); structure, positions and pixels stay
  // desktop Chromium's. Self-test: it must lay the page out as desktop Chromium does (every rect
  // within 0.5 CSS px), else the cell keeps desktop ink too (`report.inkReference.used` false).
  let ink = null,
    wv = null;
  try {
    web = await chromiumSnap({ ...snapOptions, browser, rootInWindow: around });
    validateTree(web, 'web');
    // The dump in the cell's folder stays as the host wrote it.
    nativePage = { nodes: inPage(tree.nodes, around), viewport: h.viewport };
    const inside = withoutRowsOutside(nativePage, web);
    rowsOutside = inside.lists;
    for (const l of rowsOutside)
      notes.push(
        `list ${l.path}: ${l.outside} rows that only Chromium has are outside the list's window, not compared`,
      );
    const rows = pairRows(nativePage.nodes, inside.nodes);
    web = { ...web, nodes: rows.nodes };
    for (const l of rows.lists) notes.push(`rows of ${l.path} paired by place and text: ${l.paired} of ${l.rows}`);
    tree = { ...tree, viewport: h.viewport, nodes: withUnseenBoxes(nativePage.nodes, web, h) };
    if (web.viewportUnits?.length)
      notes.push(`vh measures the window here, not the root (${around.root[3]} px): ${web.viewportUnits.join(', ')}`);
  } finally {
    await browser.close();
  }
  if (c.reference) {
    wv = await c.reference({
      ...snapOptions,
      json: join(c.dir, 'webview.json'),
      png: join(c.dir, 'webview.png'),
      pngNoText: join(c.dir, 'webview-notext.png'),
    });
    validateTree(wv, 'webview');
    wv = { ...wv, nodes: pairRows(tree.nodes, withoutRowsOutside(nativePage, wv).nodes).nodes };
    const check = sameLayout(wv, web);
    ink = { engine: wv.engine, used: check.ok, layout: check };
    if (!check.ok)
      notes.push(
        `text ink judged against desktop Chromium: ${wv.engine} lays out ${check.differ} element(s) otherwise (first ${check.first})`,
      );
  }
  // Noise floor: the same native screen captured twice (400 ms apart), same classifier.
  let noise = null;
  if (c.hydrated.png2 && existsSync(c.hydrated.png2)) {
    const n = comparePixelsAttributed(c.hydrated.png, c.hydrated.png2, join(c.dir, 'noise.png'), scale, tree, null, []);
    noise = {
      diffPixels: n.diffPixels,
      diffRatio: n.diffRatio,
      aaRatio: n.aaRatio,
      exactRatio: n.exactRatio,
      maxDelta: n.maxDelta,
    };
    if (!n.ok) failures.push(`native screen not still: ${n.diffPixels} px changed between two captures 400 ms apart`);
  }
  const reference = sourceStamp(webDir);
  // Only the deliberate self-test has a different native stylesheet.
  const source = c.meta?.rejudgedFrom
    ? c.meta.source
    : sourceStamp(join(out, 'variants', c.variant, 'dist', c.platform));
  failures.push(...inputFailures(h, web, source, v.mutation ? source : reference));
  const framework = {
    native: c.meta?.rejudgedFrom
      ? (c.meta.framework?.native ?? null)
      : frameworkStamp(join(out, 'variants', c.variant, 'dist', c.platform)),
    web: frameworkStamp(webDir),
  };
  const sameFramework = frameworkFindings(framework.native, framework.web, !!c.meta?.rejudgedFrom);
  failures.push(...sameFramework.failures);
  notes.push(...sameFramework.notes);
  if (v.base === 'app-geist') {
    const faces = web.nodes.flatMap((n) => n.fonts ?? []);
    if (!faces.length || faces.some((f) => f !== 'Geist')) failures.push('Chromium did not render with bundled Geist');
    for (const n of tree.nodes)
      if (n.font && n.font !== 'Geist') failures.push(`native font at ${n.path}: expected Geist, got ${n.font}`);
  }
  const geometry = exactGeometry(tree.nodes, web.nodes, platformRolesFor(c.platform));
  if (!geometry.compared) failures.push('no comparable node geometry');
  for (const d of geometry.differences.slice(0, 6))
    failures.push(`geometry ${d.path} ${d.sel ?? ''} ${d.field}: native ${d.native}, Chromium ${d.web}`);
  const paint = paintTree(tree, scale);
  const tr = compareTrees(paint, web, { scale, fonts: v.fonts, platform: c.platform });
  if (tr.emptyBoxes.length)
    notes.push(`place not compared, Chromium displays no such box: ${tr.emptyBoxes.join(', ')}`);
  if (tr.openPlaces.length) notes.push(`place not known on Chromium's side: ${tr.openPlaces.join('; ')}`);
  if (tr.linesNotCompared.length) notes.push(`lines not compared: ${tr.linesNotCompared.join(', ')}`);
  if (tr.placeholdersNotCompared.length)
    notes.push(`placeholder colour not compared, no value in the dump: ${tr.placeholdersNotCompared.join(', ')}`);
  if (tr.weightsNotCompared.length) notes.push(`weight not compared: ${tr.weightsNotCompared.join(', ')}`);
  // Content a platform control moved is judged where native drew it (controlShift): the capture
  // and the dump mapped into Chromium's layout, only when the structure layer explained every
  // differing box by a control.
  const aligned = (png, name) =>
    controlShift(png, paint, web, tr, scale, join(c.dir, name), join(c.dir, 'chromium.png'));
  const hydratedShift = aligned(join(c.dir, `${c.platform}-hydrated.png`), `${c.platform}-hydrated-aligned.png`);
  const judged = hydratedShift?.tree ?? paint;
  if (hydratedShift) {
    notes.push(
      `platform controls: ${hydratedShift.controls} control(s) another size moved ${hydratedShift.nodes} box(es); ` +
        `copied ${hydratedShift.copiedHeight} CSS px from Chromium (${hydratedShift.copiedContentPixels} content px); ` +
        `pixels judged where native drew them (${c.platform}-hydrated-aligned.png)`,
    );
    if (!hydratedShift.ok && hydratedShift.reason) failures.push(hydratedShift.reason);
  }
  const inside = comparedInside(tree.nodes);
  for (const view of inside)
    notes.push(`custom native view ${view.path}: its ${view.nodes.length} elements are compared, not masked`);
  const masks = platformMasks(
    judged,
    [...scrollEdgeMask(h, web.scroll, width, c.platform), ...(hydratedShift?.masks ?? [])],
    c.platform,
    web,
  );
  // Glyph anti-aliasing is the only pixel allowance (TEXT_AA): per text node, judged against the
  // same Chromium page without glyphs.
  const textCfg = TEXT_AA[c.platform] ?? null;
  // Text nodes whose box differs only by a platform control's size keep the text allowance.
  const byPlatformControl = new Set(tr.rects.filter((r) => r.byPlatformControl && !r.platform).map((r) => r.path));
  // Where the WebView draws each text node's glyphs against desktop Chromium's (ink centroids):
  // a node it places otherwise (text aligned elsewhere inside the same box) keeps the desktop ink.
  // Android Chromium's baseline sits up to 0.7 CSS px lower, so 1 px vertically, 0.5 px across.
  let placed = null,
    same = null;
  if (ink?.used && textCfg) {
    const cross = textAA(
      join(c.dir, 'webview.png'),
      join(c.dir, 'chromium.png'),
      join(c.dir, 'chromium-notext.png'),
      scale,
      paint,
      web,
      textCfg,
      { byPlatformControl, platform: c.platform },
    );
    placed = new Set(
      cross.nodes.filter((n) => n.shift && Math.abs(n.shift[0]) <= 0.5 && Math.abs(n.shift[1]) <= 1).map((n) => n.path),
    );
    ink.placedAlike = placed.size;
    ink.textNodes = cross.nodes.length;
    same = sameGlyphBackground(
      join(c.dir, 'chromium-notext.png'),
      join(c.dir, 'webview-notext.png'),
      join(c.dir, 'webview.png'),
      scale,
      wv,
    );
  }
  const inkOf = (png) => {
    if (!ink?.used || !textCfg) return textCfg;
    const r = textAA(png, join(c.dir, 'webview.png'), join(c.dir, 'webview-notext.png'), scale, paint, wv, textCfg, {
      byPlatformControl,
      platform: c.platform,
    });
    // A differently styled control can have another background under its glyphs.
    const over = new Map(
      r.nodes
        .filter((n) => Number.isFinite(n.inkRatio) && placed.has(n.path) && same(n.path))
        .map((n) => [n.path, n.inkRatio]),
    );
    return { ...textCfg, inkOverride: over, inkLabel: 'the WebView raster' };
  };
  const text = (png) =>
    textAA(png, join(c.dir, 'chromium.png'), join(c.dir, 'chromium-notext.png'), scale, judged, web, inkOf(png), {
      byPlatformControl,
      platform: c.platform,
    });
  const hydratedPNG = hydratedShift?.png ?? join(c.dir, `${c.platform}-hydrated.png`);
  const px = comparePixelsAttributed(
    hydratedPNG,
    join(c.dir, 'chromium.png'),
    join(c.dir, 'diff-hydrated.png'),
    scale,
    judged,
    web,
    masks,
    PIXEL_TOLERANCES,
    text(hydratedPNG),
    { platformUI: v.platformUI },
  );
  let snap = null,
    flicker = null;
  if (c.snapshot) {
    copyFileSync(c.snapshot.png, join(c.dir, `${c.platform}-snapshot.png`));
    const snapshotShift = aligned(join(c.dir, `${c.platform}-snapshot.png`), `${c.platform}-snapshot-aligned.png`);
    if (snapshotShift && !snapshotShift.ok && snapshotShift.reason) failures.push(`snapshot: ${snapshotShift.reason}`);
    const snapshotPNG = snapshotShift?.png ?? join(c.dir, `${c.platform}-snapshot.png`);
    snap = comparePixelsAttributed(
      snapshotPNG,
      join(c.dir, 'chromium.png'),
      join(c.dir, 'diff-snapshot.png'),
      scale,
      judged,
      web,
      masks,
      PIXEL_TOLERANCES,
      text(snapshotPNG),
      { platformUI: v.platformUI },
    );
    if (c.snapshot.dump.phase !== 'frame')
      failures.push(`snapshot phase was ${c.snapshot.dump.phase}, not a held frame`);
    flicker = compareFlicker(
      join(c.dir, `${c.platform}-snapshot.png`),
      join(c.dir, `${c.platform}-hydrated.png`),
      join(c.dir, 'diff-snapshot-vs-hydrated.png'),
      scale,
      web,
    );
    if (!flicker.ok)
      failures.push(
        `snapshot frame ≠ hydrated screen (flicker): ${flicker.diffPixels} px` +
          `${flicker.worstTile ? `, worst tile ${(flicker.worstTile.ratio * 100).toFixed(1)}%` : ''}; most in ${flicker.nodesHit
            .slice(0, 2)
            .map((n) => n.sel)
            .join(', ')}`,
      );
    const sv = c.snapshot.dump.viewport;
    if (sv[0] !== h.viewport[0] || sv[1] !== h.viewport[1])
      failures.push(`snapshot viewport ${sv.join('×')} ≠ hydrated ${h.viewport.join('×')}`);
  }
  if (tr.platformContent?.offscreen && !tr.platformContent.hosts && tr.compared <= 1) {
    notes.push(
      `platform-only screen: ${tr.compared} node compared, its page content (BakeView) not on screen (${tr.platformContent.offscreen} off screen)`,
    );
  }
  if (tr.fonts.length)
    failures.push(
      `font fallback (cell invalid): ${tr.fonts
        .slice(0, 3)
        .map((f) => `${f.sel} ${f.side} ${f.font}`)
        .join('; ')}`,
    );
  if (!tr.ok) failures.push(...describe(tr).map((l) => `structure: ${l}`));
  if (!px.ok)
    failures.push(
      px.reason
        ? `pixels (hydrated): ${px.reason}`
        : `pixels (hydrated): ${(px.diffRatio * 100).toFixed(3)}% differ, worst tile ${(px.worstTile.ratio * 100).toFixed(1)}% @${px.worstTile.x},${px.worstTile.y}; ` +
            `most in ${px.nodesHit
              .slice(0, 3)
              .map((n) => `${n.sel} (${n.px} px)`)
              .join(', ')}`,
    );
  for (const t of px.text?.failures.slice(0, 6) ?? [])
    failures.push(`text (hydrated): ${t.sel} "${t.text}": ${t.why.join('; ')}`);
  if (snap && !snap.ok)
    failures.push(
      snap.reason
        ? `pixels (snapshot frame): ${snap.reason}`
        : `pixels (snapshot frame): ${(snap.diffRatio * 100).toFixed(3)}% differ; most in ${snap.nodesHit
            .slice(0, 2)
            .map((n) => n.sel)
            .join(', ')}`,
    );
  const report = {
    platform: c.platform,
    variant: c.variant,
    mutation: v.mutation ? v.mutation.expect : null,
    scheme,
    scale,
    viewport: [width, height],
    engine: web.engine,
    deterministic,
    noise,
    ...c.meta,
    source,
    reference,
    framework,
    geometry,
    structure: {
      ok: tr.ok && geometry.ok,
      different: tr.different || !geometry.ok,
      notCompared: tr.notCompared,
      linesNotCompared: tr.linesNotCompared,
      placeholdersNotCompared: tr.placeholdersNotCompared,
      weightsNotCompared: tr.weightsNotCompared,
      textCoverage: tr.textCoverage,
      compared: tr.compared,
      cascades: tr.cascades,
      documentDelta: tr.documentDelta,
      platformContent: tr.platformContent,
      shape: tr.shape,
      notShown: tr.notShown,
      notOnNative: tr.notOnNative,
      emptyBoxes: tr.emptyBoxes,
      openPlaces: tr.openPlaces,
      rects: tr.rects,
      paint: tr.paint,
      fonts: tr.fonts,
    },
    pixels: { hydrated: strip(px), snapshot: snap && strip(snap) },
    flicker,
    masks,
    comparedInside: inside,
    rowsOutside,
    failures,
    notes,
    // Differences that platform controls explain, counted apart (README "Platform controls"):
    // controls and native fields masked, boxes moved or resized by a control's exact amount, and
    // the text nodes among them judged with the text allowance.
    platformControl: {
      masked: masks.filter((m) => /^(control|input) /.test(m.id)).length,
      boxes: tr.rects.filter((r) => r.byPlatformControl && !r.platform).length,
      textNodes: (px.text?.nodes ?? []).filter((n) => n.platformControl).map((n) => n.sel),
      ...(hydratedShift
        ? {
            copiedHeight: hydratedShift.copiedHeight,
            copiedPixels: hydratedShift.copiedPixels,
            copiedContentPixels: hydratedShift.copiedContentPixels,
            copiedBand: hydratedShift.copiedBand,
            copiedOk: hydratedShift.ok,
          }
        : {}),
    },
  };
  if (ink) report.inkReference = ink;
  // Self-test cells: each injected difference must be named at node level.
  if (v.mutation)
    report.caught = v.mutation.expect
      .filter((e) => !e.scheme || e.scheme === scheme)
      .map((e) => ({ ...e, caught: caughtBy(e, tr, px) }));
  writeFileSync(join(c.dir, 'report.json'), JSON.stringify(report, null, 2));
  return report;
}

/** Whether two reference dumps lay the page out alike: every element's rect within 0.5 CSS px. */
export function sameLayout(a, b) {
  const byPath = new Map<string, any>(b.nodes.map((n) => [n.path, n]));
  let differ = 0,
    first = '',
    max = 0;
  for (const n of a.nodes) {
    const m = byPath.get(n.path);
    const d = !m || !n.rect || !m.rect ? Infinity : Math.max(...n.rect.map((v, i) => Math.abs(v - m.rect[i])));
    if (d > 0.5) {
      differ++;
      if (!first) first = `${n.sel ?? n.path} ${JSON.stringify(n.rect)} vs ${JSON.stringify(m?.rect ?? null)}`;
    } else max = Math.max(max, d);
  }
  if (a.nodes.length !== b.nodes.length) differ += Math.abs(a.nodes.length - b.nodes.length);
  return { ok: differ === 0, compared: a.nodes.length, differ, maxDelta: +max.toFixed(3), first, desktop: b.engine };
}

export const strip = (p) => ({
  ok: p.ok,
  ...(p.fullyMasked ? { fullyMasked: true } : {}),
  ...(p.reason ? { reason: p.reason } : {}),
  diffRatio: p.diffRatio,
  diffPixels: p.diffPixels,
  aaRatio: p.aaRatio,
  textRatio: p.textRatio,
  imageRatio: p.imageRatio,
  worstTile: p.worstTile,
  topTiles: p.topTiles,
  nodesHit: p.nodesHit,
  masked: p.masked,
  size: p.size,
  text: p.text,
});

/** Whether an injected difference shows up at the node it was injected into. */
export function caughtBy(e, tr, px) {
  const at = (sel) =>
    sel && new RegExp(`(^|[ >])[a-z0-9]+${e.selector.replace('.', '\\.')}([.:]|$)`).test(sel.split(' > ').pop());
  if (e.check === 'rect')
    return tr.rects.some((r) => at(r.sel) && !r.contains) || tr.paint.some((r) => at(r.sel) && r.prop === 'line count');
  if (e.check === 'color')
    return tr.paint.some((r) => at(r.sel) && r.prop === 'color') || px.nodesHit.some((n) => at(n.sel));
  return false;
}

export const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));
