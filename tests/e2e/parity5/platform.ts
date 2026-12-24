// Platform UI (masked in the cross-platform comparison) checked per platform instead:
//   - a baseline image per device and cell (baselines/<platform>-<device>/<cell>.png): the system
//     navigation bar of examples/navigation, the whole SwiftUI screen of examples/swift-ui. A
//     missing baseline fails closed; PARITY5_UPDATE_BASELINES=1 records or updates baselines.
//   - structural facts the baseline image alone would not explain:
//       iOS 26+: Liquid Glass is really drawn (glass views in the window)
//       navigation: the system back button exists, on the left on a phone and on the right on
//       iPhone Duo (system behaviour; the page under it is compared with Chromium as usual)
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { comparePixels, DEFAULTS } from '../../parity/lib/compare.ts';
import { variantOf } from './cell.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** Same device, same OS, frozen status bar: only AA noise is tolerated. */
export const BASELINE_TOL = {
  ...DEFAULTS,
  channelThreshold: 12,
  neighborRadius: 1,
  blurRadius: 1,
  maxDiffRatio: 0.002,
  tileSize: 32,
  maxTileDiffRatio: 0.05,
};

/**
 * The status bar (time, battery, Wi-Fi) inside a platform UI baseline `region` (window points,
 * [x, y, w, h]), as masks in the region's own coordinates. The system draws it with its own
 * timing: the same screen captured twice can differ there (iPhone Duo's charging bolt and Wi-Fi
 * glyphs in dark mode), so it is not part of what a baseline holds.
 * - `dump.statusBar`: the window's status bar frame (`statusBarManager.statusBarFrame`) when it
 *   is a real strip; iPhone Duo reports a 2 pt line for it.
 * - A side rail (the page ends before the window's right edge, iPhone Duo): the rail from the
 *   top of the window down to its first glass platter (the back button), where Duo draws the
 *   clock and the indicators.
 */
export function statusBarMasks(dump, region) {
  const rects = [];
  const sb = dump.statusBar;
  if (Array.isArray(sb) && sb[2] > 0 && sb[3] > 2) rects.push(sb);
  const win = dump.window ?? [0, 0];
  const vp = dump.viewportInWindow;
  const railX = Array.isArray(vp) ? vp[0] + vp[2] : win[0];
  if (railX < win[0] - 1) {
    const platters = (dump.glassViews ?? []).map((g) => g.frame).filter((f) => f[0] >= railX - 1);
    const top = platters.length ? Math.min(...platters.map((f) => f[1])) : win[1];
    rects.push([railX, 0, win[0] - railX, top]);
  }
  // Into the region, clipped to it.
  const [rx, ry, rw, rh] = region;
  return rects
    .map((r) => {
      const x0 = Math.max(r[0], rx),
        y0 = Math.max(r[1], ry),
        x1 = Math.min(r[0] + r[2], rx + rw),
        y1 = Math.min(r[1] + r[3], ry + rh);
      return { id: 'status bar', rect: [x0 - rx, y0 - ry, x1 - x0, y1 - y0] };
    })
    .filter((m) => m.rect[2] > 0 && m.rect[3] > 0);
}

function crop(src, dst, rect /* px */) {
  const img = PNG.sync.read(readFileSync(src));
  const [x, y, w, h] = rect.map(Math.round);
  const o = new PNG({ width: Math.min(w, img.width - x), height: Math.min(h, img.height - y) });
  for (let r = 0; r < o.height; r++)
    img.data.copy(o.data, r * o.width * 4, ((y + r) * img.width + x) * 4, ((y + r) * img.width + x + o.width) * 4);
  writeFileSync(dst, PNG.sync.write(o));
  return o;
}

/**
 * @param o { platform, device, variant, cell, dump (in-app dump), screen (full-screen PNG), dir }
 */
export function platformChecks(o) {
  const v = variantOf(o.variant);
  const res: Record<string, any> = { failures: [], checks: [], baseline: null };
  if (!v.platformUI) return res;
  const ok = (name, pass, detail) => {
    res.checks.push({ name, pass, detail });
    if (!pass) res.failures.push(`platform UI: ${name}: ${detail}`);
  };
  const d = o.dump;
  const views = d.navigationBar?.views ?? [];
  if (o.platform === 'ios') {
    const major = Number(String(d.os).split('.')[0]);
    if (major >= 26)
      ok(
        'Liquid Glass drawn',
        (d.glassViews ?? []).length > 0,
        `${(d.glassViews ?? []).length} glass view(s): ` +
          [...new Set((d.glassViews ?? []).map((g) => g.class))].slice(0, 4).join(', '),
      );
    if (v.platformUI === 'header') {
      // iOS 26+: every bar button group sits on its own Liquid Glass platter; the back button is
      // the only single-button platter (square), the page's two right items share a wider one.
      // On iPhone Duo the platters live in a side rail outside the bar's own views, so they are
      // found among the window's glass views. Before iOS 26: the bar buttons the page added are
      // wrapped (NavigationButtonBar.ItemWrapperView) and the back button is the one that is not.
      const same = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 0.5);
      const wrappers = views.filter((x) => x.class.includes('ItemWrapperView')).map((x) => x.frame);
      const platters = (d.glassViews ?? []).filter(
        (g) =>
          /Platter|PlatformGlassInteraction/.test(g.class) && Math.abs(g.frame[2] - g.frame[3]) < 2 && g.frame[2] <= 64,
      );
      const back = platters.length
        ? platters
        : views.filter((x) => x.class === '_UIButtonBarButton' && !wrappers.some((w) => same(w, x.frame)));
      const width = d.window[0];
      const duo = /duo/i.test(o.device);
      if (!back.length) ok('back button present', false, 'no back button found in the navigation bar');
      else {
        const mid = back[0].frame[0] + back[0].frame[2] / 2;
        ok(
          duo ? 'back button on the right (iPhone Duo)' : 'back button on the left',
          duo ? mid > width / 2 : mid < width / 2,
          `back button at x ${back[0].frame[0]}–${back[0].frame[0] + back[0].frame[2]} of ${width}`,
        );
      }
      ok(
        'page starts under the bar',
        Math.abs(d.viewportInWindow[1] - (d.navigationBar.frame[1] + d.navigationBar.frame[3])) < 0.5,
        `viewport top ${d.viewportInWindow[1]}, bar bottom ${d.navigationBar.frame[1] + d.navigationBar.frame[3]}`,
      );
    }
  }
  if (v.platformUI === 'tabBar' && o.platform === 'mac') {
    // macOS: a segmented tab group centered in the window toolbar (BakeNativeTabToolbar).
    const t = d.tabToolbar,
      items = d.coreTabBar?.items ?? [];
    ok('toolbar tab group', !!t && t.segments === items.length && items.length > 0, JSON.stringify(t ?? null));
    if (t) ok('centered, first tab selected', t.centered && t.selected === items.indexOf('home'), JSON.stringify(t));
    return res; // the toolbar is window chrome outside the captured page: no baseline image
  }
  if (v.platformUI === 'header' && o.platform === 'mac') {
    // macOS: the header is the window toolbar, outside the captured page; with no bar in the
    // capture a baseline image would only be a second, stale copy of the page (which is compared
    // with Chromium as usual).
    return res;
  }
  if (v.platformUI === 'tabBar') {
    // TabBar: the platform's tab bar at the bottom, full width (iOS 26 floats it inset),
    // the core's selection on it, and the page's viewport ending at the bar's top edge. iPhone
    // Duo puts it in the side rail instead (full height at the window's right edge, like its
    // back button): there the page must end before the rail, which also holds the bar's
    // platter margin, so the viewport's right edge is at or left of the bar.
    const bar = d.tabBar;
    ok(
      'native tab bar drawn',
      Array.isArray(bar) && bar[3] > 0,
      bar ? `bar ${bar.join(', ')}` : `no tab bar (core tab bar: ${JSON.stringify(d.coreTabBar ?? null)})`,
    );
    if (Array.isArray(bar)) {
      const win = d.window;
      const rail = o.platform !== 'android' && bar[3] > bar[2] && Math.abs(bar[3] - win[1]) < 1;
      if (rail) {
        ok(
          'bar in the side rail',
          Math.abs(bar[0] + bar[2] - win[0]) < 1 && Math.abs(bar[1]) < 1,
          `bar ${bar.join(', ')}, window ${win.join('×')}`,
        );
        const vpRight = d.viewportInWindow[0] + d.viewportInWindow[2];
        ok('page ends before the rail', vpRight <= bar[0] + 0.5, `viewport right ${vpRight}, bar left ${bar[0]}`);
      } else {
        ok(
          'bar at the bottom',
          Math.abs(bar[1] + bar[3] - win[1]) < 1,
          `bar bottom ${bar[1] + bar[3]}, window height ${win[1]}`,
        );
        const vpBottom =
          o.platform === 'android' ? d.pageInView + d.viewport[1] : d.viewportInWindow[1] + d.viewportInWindow[3];
        ok('page ends at the bar', Math.abs(vpBottom - bar[1]) < 1, `viewport bottom ${vpBottom}, bar top ${bar[1]}`);
      }
    }
    if (d.coreTabBar) ok('first tab selected', d.coreTabBar.selected === 'home', JSON.stringify(d.coreTabBar));
  }
  if (o.platform === 'windows' && v.platformUI === 'header') {
    // The host's Fluent header bar (bake-host-windows header.rs): drawn for the core's header,
    // full width at the top of the window, the page's viewport right under it.
    const bar = d.navigationBar?.frame;
    ok(
      'native navigation bar drawn',
      !!bar && bar[3] > 0,
      bar ? `bar ${bar.join(', ')}` : `no bar (core header: ${JSON.stringify(d.header ?? null)})`,
    );
    if (bar) {
      ok(
        'bar spans the window',
        Math.abs(bar[0]) < 0.5 && Math.abs(bar[1]) < 0.5 && Math.abs(bar[2] - d.window[0]) < 0.5,
        `bar ${bar.join(', ')}, window ${d.window.join('×')}`,
      );
      ok(
        'page starts under the bar',
        Math.abs(d.viewportInWindow[1] - (bar[1] + bar[3])) < 0.5,
        `viewport top ${d.viewportInWindow[1]}, bar bottom ${bar[1] + bar[3]}`,
      );
    }
  }
  if (o.platform === 'android' && v.platformUI === 'header') {
    // BakeNativeView's header bar (android.widget.Toolbar, HeaderBar.kt): drawn for the core's
    // header at the top of the view, full width, the page starting right under it.
    const bar = d.navigationBar?.frame;
    ok(
      'native navigation bar drawn',
      !!bar && bar[3] > 0,
      bar ? `bar ${bar.join(', ')}` : `no bar (core header: ${JSON.stringify(d.header ?? null)})`,
    );
    if (bar) {
      ok(
        'bar spans the view',
        Math.abs(bar[0]) < 0.5 && Math.abs(bar[2] - d.window[0]) < 0.5,
        `bar ${bar.join(', ')}, view ${d.window.join('×')}`,
      );
      ok(
        'page starts under the bar',
        Math.abs(d.pageInView - (bar[1] + bar[3])) < 0.5,
        `page top ${d.pageInView}, bar bottom ${bar[1] + bar[3]}`,
      );
    }
  }
  // Baseline image of the platform region.
  const shot = PNG.sync.read(readFileSync(o.screen));
  const s = shot.width / d.window[0];
  // The bar plus its glass button platters (on iPhone Duo they sit in a side rail below the
  // bar's own frame), full width, from the top of the screen.
  const barPlatters = (d.glassViews ?? []).filter((g) => /Platter|PlatformGlassInteraction/.test(g.class));
  const bottom = Math.max(
    d.navigationBar ? d.navigationBar.frame[1] + d.navigationBar.frame[3] : 0,
    ...barPlatters.map((g) => g.frame[1] + g.frame[3] + 4),
  );
  const region =
    v.platformUI === 'header' && d.navigationBar
      ? [0, 0, d.window[0], Math.min(d.window[1], bottom)]
      : v.platformUI === 'tabBar' && Array.isArray(d.tabBar)
        ? [0, d.tabBar[1], d.window[0], d.window[1] - d.tabBar[1]]
        : [0, 0, d.window[0], d.window[1]];
  res.region = region;
  const cur = join(o.dir, 'platform-ui.png');
  crop(
    o.screen,
    cur,
    region.map((x) => x * s),
  );
  const updateBaselines = process.env.PARITY5_UPDATE_BASELINES === '1';
  const base = join(
    o.baselinesDir ?? join(here, 'baselines'),
    `${o.platform}-${o.device.replace(/\s+/g, '-')}`,
    `${o.cell}.png`,
  );
  if (updateBaselines) {
    mkdirSync(dirname(base), { recursive: true });
    copyFileSync(cur, base);
    res.baseline = { status: 'recorded', path: base };
    res.checks.push({ name: 'baseline', pass: null, detail: `recorded ${base}` });
  } else if (!existsSync(base)) {
    res.baseline = { status: 'missing', path: base };
    ok(
      'per-device baseline present',
      false,
      `missing baseline ${base} (run with PARITY5_UPDATE_BASELINES=1 to record)`,
    );
  } else {
    const masks = statusBarMasks(d, region);
    const p = comparePixels(cur, base, join(o.dir, 'diff-platform-ui.png'), s, BASELINE_TOL, masks);
    res.baseline = {
      status: p.ok ? 'match' : 'changed',
      path: base,
      diffRatio: p.diffRatio,
      worstTile: p.worstTile,
      masks: masks.map((m) => m.rect),
    };
    ok(
      'matches the per-device baseline',
      p.ok,
      `${(p.diffRatio * 100).toFixed(3)}% differ, worst tile ${(p.worstTile.ratio * 100).toFixed(1)}% → ${join(o.dir, 'diff-platform-ui.png')}`,
    );
  }
  return res;
}
