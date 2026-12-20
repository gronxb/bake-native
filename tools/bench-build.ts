#!/usr/bin/env node
// Generates identical binary `.baked` + `.js`/`.hbc` (+ optional `--web-out` HTML) dark-theme
// CoinList showcase & benchmark payload for Web, macOS/Windows GPUI, iOS Signal UIKit, and Android.
//
// Usage:
//   node tools/bench-build.ts --out /tmp/bake_bench [--web-out /tmp/bake_web] [--hermesc /path/to/hermesc] [--width 412] [--height 880]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CUSTOM_TYPE, STYLE_KEY as StyleKey, TAG_ID as Tag, UNIT_POINT } from '../packages/core/src/signal/style-keys.js';
import { computeHbcIdentity, encodeBaked } from '../packages/core/src/signal/baked-format.js';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}

const outDir = arg('--out', '/tmp/bake_bench');
const webOut = arg('--web-out', '');
const width = Number(arg('--width', '412'));
const height = Number(arg('--height', '880'));
const hermesc = arg('--hermesc', '');
const POOL = 18;
const COUNT = 500;
const ROW_H = 68;
const HDR_H = 112;

const COINS_SEED: [string, string, number, number][] = [
  ['BTC', 'Bitcoin', 64210.45, 0xfff59e0b],
  ['ETH', 'Ethereum', 3418.2, 0xff6366f1],
  ['SOL', 'Solana', 178.64, 0xff10b981],
  ['XRP', 'Ripple', 0.6245, 0xff3b82f6],
  ['ADA', 'Cardano', 0.581, 0xff0ea5e9],
  ['DOGE', 'Dogecoin', 0.1642, 0xffeab308],
  ['AVAX', 'Avalanche', 38.9, 0xffef4444],
  ['DOT', 'Polkadot', 7.42, 0xffec4899],
  ['LINK', 'Chainlink', 18.75, 0xff2563eb],
  ['UNI', 'Uniswap', 11.28, 0xffd946ef],
  ['NEAR', 'NEAR', 6.84, 0xff22c55e],
  ['SUI', 'Sui', 2.14, 0xff06b6d4],
];

function formatPrice(p) {
  if (p >= 1000) {
    const parts = p.toFixed(2).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return '$' + parts.join('.');
  }
  if (p >= 1) return '$' + p.toFixed(2);
  return '$' + p.toFixed(4);
}

function makeCoin(i) {
  const base = COINS_SEED[i % COINS_SEED.length];
  const tier = Math.floor(i / COINS_SEED.length);
  const price = base[2] * (1 + (tier % 9) * 0.037);
  const chg = (((i * 7 + 3) % 21) - 10) * 1.18 + 0.45;
  const up = chg >= 0;
  const pts = [];
  for (let k = 0; k < 14; k++) {
    const x = k * (96 / 13);
    const wave = Math.sin(i * 1.37 + k * 0.85) * 6.5 + Math.cos(i * 0.61 + k * 1.35) * 3.5;
    const trend = up ? 24 - k * 1.25 : 8 + k * 1.25;
    const y = Math.max(3, Math.min(29, trend + wave));
    pts.push(Number(x.toFixed(2)), Number(y.toFixed(2)));
  }
  return {
    initial: base[0][0],
    ticker: tier === 0 ? base[0] : `${base[0]}${tier + 1}`,
    name: tier === 0 ? base[1] : `${base[1]} #${i + 1}`,
    price,
    priceText: formatPrice(price),
    chg,
    chgText: `${up ? '+' : ''}${chg.toFixed(2)}%`,
    up,
    avatarBg: base[3],
    pts,
  };
}

const initialCoins = [];
for (let i = 0; i < POOL; i++) initialCoins.push(makeCoin(i));

const innerW = Math.max(300, width - 32);
const avatarW = 36;
const priceColW = 108;
const chartW = Math.min(136, Math.max(84, Math.round(innerW * 0.27)));
const nameColW = Math.max(100, innerW - avatarW - chartW - priceColW - 24);
const tabW = Math.floor((innerW - 8) / 3);

// 1. Build JS bundle that adopts the exact baked tree (viewsCreatedOnAdopt === 0!)
const jsSource = `(function() {
  var W = globalThis.__bnViewport ? globalThis.__bnViewport.width : ${width};
  var H = globalThis.__bnViewport ? globalThis.__bnViewport.height : ${height};
  var ROW_H = ${ROW_H}, HDR_H = ${HDR_H}, POOL = ${POOL}, COUNT = ${COUNT};
  var SEED = ${JSON.stringify(COINS_SEED)};
  function fmtPrice(p) {
    if (p >= 1000) {
      var s = p.toFixed(2).split(".");
      s[0] = s[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
      return "$" + s.join(".");
    }
    return p >= 1 ? "$" + p.toFixed(2) : "$" + p.toFixed(4);
  }
  var coins = [];
  for (var i = 0; i < COUNT; i++) {
    var base = SEED[i % SEED.length];
    var tier = Math.floor(i / SEED.length);
    var price = base[2] * (1 + (tier % 9) * 0.037);
    var chg = (((i * 7 + 3) % 21) - 10) * 1.18 + 0.45;
    var up = chg >= 0;
    var pts = [];
    for (var k = 0; k < 14; k++) {
      var x = k * (96 / 13);
      var wave = Math.sin(i * 1.37 + k * 0.85) * 6.5 + Math.cos(i * 0.61 + k * 1.35) * 3.5;
      var trend = up ? (24 - k * 1.25) : (8 + k * 1.25);
      var y = Math.max(3, Math.min(29, trend + wave));
      pts.push(y < 3 ? 3 : y > 29 ? 29 : y);
    }
    var pairPts = [];
    for (var k2 = 0; k2 < 14; k2++) {
      pairPts.push(k2 * (96 / 13), pts[k2]);
    }
    coins.push({
      initial: base[0][0],
      ticker: tier === 0 ? base[0] : base[0] + (tier + 1),
      name: tier === 0 ? base[1] : base[1] + " #" + (i + 1),
      price: price,
      chg: chg,
      up: up,
      avatarBg: base[3],
      pts: pairPts
    });
  }

  var tree = __bn.takeHydrationTree();
  var list, slots = [], slotRow = [];
  if (tree && tree.children && tree.children.length > 0) {
    var col = tree.children[0];
    var listNode = col.children[1];
    list = listNode.h;
    for (var s = 0; s < listNode.children.length; s++) {
      var row = listNode.children[s];
      var avatar = row.children[0];
      var nameCol = row.children[1];
      var chart = row.children[2];
      var rightCol = row.children[3];
      var badge = rightCol.children[1];
      slots.push({
        avatar: avatar.h,
        avatarT: avatar.children[0].h,
        nameT: nameCol.children[0].h,
        symT: nameCol.children[1].h,
        chart: chart.h,
        priceT: rightCol.children[0].h,
        badge: badge.h,
        badgeT: badge.children[0].h
      });
      slotRow.push(s);
    }
  } else {
    var root = __bn.root();
    var colH = __bn.create(${Tag.View});
    __bn.style(colH, ${StyleKey.width}, W, 0);
    __bn.style(colH, ${StyleKey.height}, H, 0);
    __bn.style(colH, ${StyleKey.backgroundColor}, 0xFF0B0E14, 0);
    var hdr = __bn.create(${Tag.View});
    __bn.style(hdr, ${StyleKey.width}, W, 0);
    __bn.style(hdr, ${StyleKey.height}, HDR_H, 0);
    __bn.style(hdr, ${StyleKey.backgroundColor}, 0xFF0B0E14, 0);
    __bn.insert(colH, hdr, null);
    list = __bn.create(${Tag.List});
    __bn.style(list, ${StyleKey.width}, W, 0);
    __bn.style(list, ${StyleKey.height}, H - HDR_H, 0);
    __bn.style(list, ${StyleKey.listItemCount}, COUNT, 0);
    __bn.style(list, ${StyleKey.listItemHeight}, ROW_H, 0);
    for (var s2 = 0; s2 < POOL; s2++) {
      var rowH = __bn.create(${Tag.View});
      __bn.style(rowH, ${StyleKey.flexDirection}, 0, 0);
      __bn.style(rowH, ${StyleKey.alignItems}, 2, 0);
      __bn.style(rowH, ${StyleKey.width}, W, 0);
      __bn.style(rowH, ${StyleKey.height}, ROW_H, 0);
      var av = __bn.create(${Tag.View});
      var avT = __bn.create(${Tag.Text});
      __bn.insert(av, avT, null);
      var nc = __bn.create(${Tag.View});
      var nT = __bn.create(${Tag.Text});
      var sT = __bn.create(${Tag.Text});
      __bn.insert(nc, nT, null); __bn.insert(nc, sT, null);
      var ch = __bn.createCustom(${CUSTOM_TYPE.Chart});
      var rc = __bn.create(${Tag.View});
      var pT = __bn.create(${Tag.Text});
      var bg = __bn.create(${Tag.View});
      var bgT = __bn.create(${Tag.Text});
      __bn.insert(bg, bgT, null);
      __bn.insert(rc, pT, null); __bn.insert(rc, bg, null);
      __bn.insert(rowH, av, null); __bn.insert(rowH, nc, null); __bn.insert(rowH, ch, null); __bn.insert(rowH, rc, null);
      __bn.insert(list, rowH, null);
      slots.push({ avatar: av, avatarT: avT, nameT: nT, symT: sT, chart: ch, priceT: pT, badge: bg, badgeT: bgT });
      slotRow.push(s2);
    }
    __bn.insert(colH, list, null);
    __bn.insert(root, colH, null);
  }

  __bn.handlers(list, 2);
  var listKey = __bn.key(list);
  globalThis.__bnDispatch = function(key, type, payload) {
    if (key === listKey && type === "bind") {
      var slot = Math.floor(payload / 16777216);
      var pos = Math.floor(payload % 16777216);
      if (slot >= 0 && slot < slots.length && pos >= 0 && pos < COUNT) {
        slotRow[slot] = pos;
        var c = coins[pos];
        var sl = slots[slot];
        __bn.style(sl.avatar, ${StyleKey.backgroundColor}, c.avatarBg, 0);
        __bn.text(sl.avatarT, c.initial);
        __bn.text(sl.nameT, c.name);
        __bn.text(sl.symT, c.ticker);
        __bn.text(sl.priceT, fmtPrice(c.price));
        __bn.style(sl.badge, ${StyleKey.backgroundColor}, c.up ? 0xFF16A34A : 0xFFDC2626, 0);
        __bn.text(sl.badgeT, (c.up ? "+" : "") + c.chg.toFixed(2) + "%");
        __bn.style(sl.chart, ${StyleKey.lineColor}, c.up ? 0xFF22C55E : 0xFFEF4444, 0);
        __bn.chart(sl.chart, c.pts);
        __bn.commit();
      }
      return true;
    }
    if (key === listKey && type === "unbind") {
      var u = Math.floor(payload);
      if (u >= 0 && u < slotRow.length) slotRow[u] = -1;
      return true;
    }
    return false;
  };
  __bn.commit();

  // Attach initial sparkline points without creating any new views
  for (var i2 = 0; i2 < slots.length; i2++) {
    __bn.chart(slots[i2].chart, coins[i2].pts);
  }
  __bn.commit();

  var tick = 0;
  setInterval(function() {
    tick++;
    for (var k = 0; k < 4; k++) {
      var s = (tick + k) % slots.length;
      var r = slotRow[s];
      if (r >= 0 && r < COUNT) {
        var delta = coins[r].price * (tick % 2 === 0 ? 0.0014 : -0.0011);
        coins[r].price = Math.max(0.0001, coins[r].price + delta);
        __bn.text(slots[s].priceT, fmtPrice(coins[r].price));
      }
    }
    var st = __bn.commit();
    if (tick <= 5 || tick % 20 === 0) {
      console.log("quoteTick=" + tick + " layoutMs=" + st.layoutMs.toFixed(4) + " hostCalls=" + st.hostCalls);
    }
  }, 100);
})();
`;

fs.mkdirSync(outDir, { recursive: true });
const jsPath = path.join(outDir, 'app.js');
fs.writeFileSync(jsPath, jsSource);

let bundlePath = jsPath;
let bundleBytes = Buffer.from(jsSource, 'utf8');
if (hermesc && fs.existsSync(hermesc)) {
  const hbcPath = path.join(outDir, 'app.hbc');
  execFileSync(hermesc, ['-emit-binary', '-O', '-out', hbcPath, jsPath], { stdio: 'inherit' });
  bundlePath = hbcPath;
  bundleBytes = fs.readFileSync(hbcPath);
}

// 2. Build matching binary `.baked` tree
const bakedTree = {
  kind: Tag.View,
  styles: [
    [StyleKey.width, width, UNIT_POINT],
    [StyleKey.height, height, UNIT_POINT],
    [StyleKey.backgroundColor, 0xff0b0e14, UNIT_POINT],
  ],
  children: [
    // Header: Segment tabs (All / Gainers / Losers) + subtitle
    {
      kind: Tag.View,
      styles: [
        [StyleKey.width, width, UNIT_POINT],
        [StyleKey.height, HDR_H, UNIT_POINT],
        [StyleKey.backgroundColor, 0xff0b0e14, UNIT_POINT],
        [StyleKey.paddingLeft, 16, UNIT_POINT],
        [StyleKey.paddingRight, 16, UNIT_POINT],
        [StyleKey.paddingTop, 16, UNIT_POINT],
        [StyleKey.gap, 12, UNIT_POINT],
      ],
      children: [
        // Segmented control bar
        {
          kind: Tag.View,
          styles: [
            [StyleKey.flexDirection, 0, UNIT_POINT],
            [StyleKey.alignItems, 2, UNIT_POINT],
            [StyleKey.width, innerW, UNIT_POINT],
            [StyleKey.height, 40, UNIT_POINT],
            [StyleKey.backgroundColor, 0xff131823, UNIT_POINT],
            [StyleKey.borderRadius, 10, UNIT_POINT],
            [StyleKey.paddingLeft, 4, UNIT_POINT],
            [StyleKey.paddingRight, 4, UNIT_POINT],
          ],
          children: [
            ['All', true],
            ['Gainers', false],
            ['Losers', false],
          ].map(([label, active]) => ({
            kind: Tag.View,
            styles: [
              [StyleKey.alignItems, 2, UNIT_POINT],
              [StyleKey.justifyContent, 2, UNIT_POINT],
              [StyleKey.width, tabW, UNIT_POINT],
              [StyleKey.height, 32, UNIT_POINT],
              [StyleKey.backgroundColor, active ? 0xff1e293b : 0x00000000, UNIT_POINT],
              [StyleKey.borderRadius, 8, UNIT_POINT],
            ],
            children: [
              {
                kind: Tag.Text,
                text: label,
                styles: [
                  [StyleKey.width, tabW, UNIT_POINT],
                  [StyleKey.height, 20, UNIT_POINT],
                  [StyleKey.color, active ? 0xfff8fafc : 0xff94a3b8, UNIT_POINT],
                  [StyleKey.fontSize, 13, UNIT_POINT],
                  [StyleKey.fontWeight, 600, UNIT_POINT],
                  [StyleKey.textAlign, 1, UNIT_POINT],
                ],
              },
            ],
          })),
        },
        // Subtitle row
        {
          kind: Tag.View,
          styles: [
            [StyleKey.flexDirection, 0, UNIT_POINT],
            [StyleKey.alignItems, 2, UNIT_POINT],
            [StyleKey.justifyContent, 3, UNIT_POINT],
            [StyleKey.width, innerW, UNIT_POINT],
            [StyleKey.height, 24, UNIT_POINT],
          ],
          children: [
            {
              kind: Tag.Text,
              text: `${COUNT} live coins`,
              styles: [
                [StyleKey.width, 160, UNIT_POINT],
                [StyleKey.height, 20, UNIT_POINT],
                [StyleKey.color, 0xff64748b, UNIT_POINT],
                [StyleKey.fontSize, 13, UNIT_POINT],
                [StyleKey.fontWeight, 500, UNIT_POINT],
              ],
            },
            {
              kind: Tag.Text,
              text: '10 Hz · Signal Engine',
              styles: [
                [StyleKey.width, 160, UNIT_POINT],
                [StyleKey.height, 20, UNIT_POINT],
                [StyleKey.color, 0xff38bdf8, UNIT_POINT],
                [StyleKey.fontSize, 12, UNIT_POINT],
                [StyleKey.fontWeight, 600, UNIT_POINT],
                [StyleKey.textAlign, 2, UNIT_POINT],
              ],
            },
          ],
        },
      ],
    },
    // Virtualized 500-row List
    {
      kind: Tag.List,
      styles: [
        [StyleKey.width, width, UNIT_POINT],
        [StyleKey.height, height - HDR_H, UNIT_POINT],
        [StyleKey.backgroundColor, 0xff0b0e14, UNIT_POINT],
        [StyleKey.listItemCount, COUNT, UNIT_POINT],
        [StyleKey.listItemHeight, ROW_H, UNIT_POINT],
      ],
      children: initialCoins.map((c, s) => ({
        kind: Tag.View,
        styles: [
          [StyleKey.flexDirection, 0, UNIT_POINT],
          [StyleKey.alignItems, 2, UNIT_POINT],
          [StyleKey.width, width, UNIT_POINT],
          [StyleKey.height, ROW_H, UNIT_POINT],
          [StyleKey.paddingLeft, 16, UNIT_POINT],
          [StyleKey.paddingRight, 16, UNIT_POINT],
          [StyleKey.gap, 10, UNIT_POINT],
          [StyleKey.backgroundColor, s % 2 === 0 ? 0xff0e121b : 0xff0b0e14, UNIT_POINT],
        ],
        children: [
          // Circular color avatar badge
          {
            kind: Tag.View,
            styles: [
              [StyleKey.alignItems, 2, UNIT_POINT],
              [StyleKey.justifyContent, 2, UNIT_POINT],
              [StyleKey.width, avatarW, UNIT_POINT],
              [StyleKey.height, avatarW, UNIT_POINT],
              [StyleKey.borderRadius, 18, UNIT_POINT],
              [StyleKey.backgroundColor, c.avatarBg, UNIT_POINT],
            ],
            children: [
              {
                kind: Tag.Text,
                text: c.initial,
                styles: [
                  [StyleKey.width, avatarW, UNIT_POINT],
                  [StyleKey.height, 20, UNIT_POINT],
                  [StyleKey.color, 0xffffffff, UNIT_POINT],
                  [StyleKey.fontSize, 15, UNIT_POINT],
                  [StyleKey.fontWeight, 700, UNIT_POINT],
                  [StyleKey.textAlign, 1, UNIT_POINT],
                ],
              },
            ],
          },
          // Name + Ticker column
          {
            kind: Tag.View,
            styles: [
              [StyleKey.width, nameColW, UNIT_POINT],
              [StyleKey.height, 40, UNIT_POINT],
              [StyleKey.justifyContent, 2, UNIT_POINT],
              [StyleKey.gap, 2, UNIT_POINT],
            ],
            children: [
              {
                kind: Tag.Text,
                text: c.name,
                styles: [
                  [StyleKey.width, nameColW, UNIT_POINT],
                  [StyleKey.height, 20, UNIT_POINT],
                  [StyleKey.color, 0xfff8fafc, UNIT_POINT],
                  [StyleKey.fontSize, 14, UNIT_POINT],
                  [StyleKey.fontWeight, 700, UNIT_POINT],
                ],
              },
              {
                kind: Tag.Text,
                text: c.ticker,
                styles: [
                  [StyleKey.width, nameColW, UNIT_POINT],
                  [StyleKey.height, 16, UNIT_POINT],
                  [StyleKey.color, 0xff64748b, UNIT_POINT],
                  [StyleKey.fontSize, 12, UNIT_POINT],
                  [StyleKey.fontWeight, 500, UNIT_POINT],
                ],
              },
            ],
          },
          // Sparkline chart
          {
            kind: Tag.Custom,
            customTypeId: CUSTOM_TYPE.Chart,
            styles: [
              [StyleKey.width, chartW, UNIT_POINT],
              [StyleKey.height, 34, UNIT_POINT],
              [StyleKey.lineColor, c.up ? 0xff22c55e : 0xffef4444, UNIT_POINT],
            ],
          },
          // Right column: Price + colored % change pill
          {
            kind: Tag.View,
            styles: [
              [StyleKey.alignItems, 3, UNIT_POINT],
              [StyleKey.justifyContent, 2, UNIT_POINT],
              [StyleKey.width, priceColW, UNIT_POINT],
              [StyleKey.height, 46, UNIT_POINT],
              [StyleKey.gap, 4, UNIT_POINT],
            ],
            children: [
              {
                kind: Tag.Text,
                text: c.priceText,
                styles: [
                  [StyleKey.width, priceColW, UNIT_POINT],
                  [StyleKey.height, 20, UNIT_POINT],
                  [StyleKey.color, 0xfff8fafc, UNIT_POINT],
                  [StyleKey.fontSize, 14, UNIT_POINT],
                  [StyleKey.fontWeight, 700, UNIT_POINT],
                  [StyleKey.textAlign, 2, UNIT_POINT],
                ],
              },
              {
                kind: Tag.View,
                styles: [
                  [StyleKey.alignItems, 2, UNIT_POINT],
                  [StyleKey.justifyContent, 2, UNIT_POINT],
                  [StyleKey.width, 72, UNIT_POINT],
                  [StyleKey.height, 22, UNIT_POINT],
                  [StyleKey.borderRadius, 6, UNIT_POINT],
                  [StyleKey.backgroundColor, c.up ? 0xff16a34a : 0xffdc2626, UNIT_POINT],
                ],
                children: [
                  {
                    kind: Tag.Text,
                    text: c.chgText,
                    styles: [
                      [StyleKey.width, 72, UNIT_POINT],
                      [StyleKey.height, 16, UNIT_POINT],
                      [StyleKey.color, 0xffffffff, UNIT_POINT],
                      [StyleKey.fontSize, 11, UNIT_POINT],
                      [StyleKey.fontWeight, 700, UNIT_POINT],
                      [StyleKey.textAlign, 1, UNIT_POINT],
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })),
    },
  ],
};

const hbcIdentity = computeHbcIdentity(bundleBytes);
const bakedBytes = encodeBaked(
  { children: [bakedTree] },
  {
    screenName: 'coin-list',
    hbcVersion: 100,
    hbcIdentity,
    viewportW: width,
    viewportH: height,
  },
);
const bakedPath = path.join(outDir, 'frame.baked');
fs.writeFileSync(bakedPath, bakedBytes);

// 3. Optional identical Web HTML build for pixel-matched multi-platform showcase recording
if (webOut) {
  fs.mkdirSync(webOut, { recursive: true });
  const webHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>BakeNative Markets</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%; background: #0b0e14; color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
    overflow: hidden;
  }
  .app { width: 100%; height: 100%; display: flex; flex-direction: column; background: #0b0e14; }
  .hdr {
    height: ${HDR_H}px; flex-shrink: 0; padding: 16px 16px 0;
    display: flex; flex-direction: column; gap: 12px; background: #0b0e14;
  }
  .tabs {
    height: 40px; border-radius: 10px; background: #131823; padding: 4px;
    display: flex; align-items: center;
  }
  .tab {
    flex: 1; height: 32px; border-radius: 8px; display: flex; align-items: center; justify-content: center;
    font-size: 13px; font-weight: 600; color: #94a3b8;
  }
  .tab.active { background: #1e293b; color: #f8fafc; }
  .sub {
    height: 24px; display: flex; align-items: center; justify-content: space-between;
    font-size: 13px; color: #64748b; font-weight: 500;
  }
  .sub .live { color: #38bdf8; font-size: 12px; font-weight: 600; }
  .list { flex: 1; overflow-y: auto; scrollbar-width: none; }
  .list::-webkit-scrollbar { display: none; }
  .row {
    height: ${ROW_H}px; padding: 0 16px; display: flex; align-items: center; gap: 10px;
  }
  .row.alt { background: #0e121b; }
  .avatar {
    width: 36px; height: 36px; border-radius: 18px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    color: #fff; font-size: 15px; font-weight: 700;
  }
  .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .name { font-size: 14px; font-weight: 700; color: #f8fafc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sym { font-size: 12px; font-weight: 500; color: #64748b; }
  .chart { width: ${chartW}px; height: 34px; flex-shrink: 0; }
  .right { width: ${priceColW}px; flex-shrink: 0; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  .price { font-size: 14px; font-weight: 700; color: #f8fafc; font-variant-numeric: tabular-nums; }
  .pill {
    width: 72px; height: 22px; border-radius: 6px;
    display: flex; align-items: center; justify-content: center;
    font-size: 11px; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums;
  }
</style>
</head>
<body>
<div class="app">
  <div class="hdr">
    <div class="tabs">
      <div class="tab active">All</div>
      <div class="tab">Gainers</div>
      <div class="tab">Losers</div>
    </div>
    <div class="sub">
      <span>${COUNT} live coins</span>
      <span class="live">10 Hz · Signal Engine</span>
    </div>
  </div>
  <div class="list" id="list"></div>
</div>
<script>
const SEED = ${JSON.stringify(COINS_SEED)};
const COUNT = ${COUNT};
function hex(argb) { return '#' + (argb & 0xFFFFFF).toString(16).padStart(6, '0'); }
function fmtPrice(p) {
  if (p >= 1000) {
    const s = p.toFixed(2).split('.');
    s[0] = s[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
    return '$' + s.join('.');
  }
  return p >= 1 ? '$' + p.toFixed(2) : '$' + p.toFixed(4);
}
const coins = [];
const listEl = document.getElementById('list');
const priceEls = [];
for (let i = 0; i < COUNT; i++) {
  const base = SEED[i % SEED.length];
  const tier = Math.floor(i / SEED.length);
  const price = base[2] * (1 + (tier % 9) * 0.037);
  const chg = (((i * 7 + 3) % 21) - 10) * 1.18 + 0.45;
  const up = chg >= 0;
  const pts = [];
  for (let k = 0; k < 14; k++) {
    const x = (k * (96 / 13)).toFixed(1);
    const wave = Math.sin(i * 1.37 + k * 0.85) * 6.5 + Math.cos(i * 0.61 + k * 1.35) * 3.5;
    const trend = up ? (24 - k * 1.25) : (8 + k * 1.25);
    const y = Math.max(3, Math.min(29, trend + wave)).toFixed(1);
    pts.push(x + ',' + y);
  }
  coins.push({ price });
  const row = document.createElement('div');
  row.className = i % 2 === 0 ? 'row alt' : 'row';
  const stroke = up ? '#22c55e' : '#ef4444';
  const pillBg = up ? '#16a34a' : '#dc2626';
  const lastPt = pts[pts.length - 1].split(',');
  row.innerHTML =
    '<div class="avatar" style="background:' + hex(base[3]) + '">' + base[0][0] + '</div>' +
    '<div class="meta"><div class="name">' + (tier === 0 ? base[1] : base[1] + ' #' + (i + 1)) + '</div><div class="sym">' + (tier === 0 ? base[0] : base[0] + (tier + 1)) + '</div></div>' +
    '<svg class="chart" viewBox="0 0 96 32" preserveAspectRatio="none"><polyline fill="none" stroke="' + stroke + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + pts.join(' ') + '"/><circle cx="' + lastPt[0] + '" cy="' + lastPt[1] + '" r="2.5" fill="' + stroke + '"/></svg>' +
    '<div class="right"><div class="price">' + fmtPrice(price) + '</div><div class="pill" style="background:' + pillBg + '">' + (up ? '+' : '') + chg.toFixed(2) + '%</div></div>';
  priceEls.push(row.querySelector('.price'));
  listEl.appendChild(row);
}
let tick = 0;
setInterval(() => {
  tick++;
  for (let k = 0; k < 4; k++) {
    const idx = (tick + k) % 20;
    const delta = coins[idx].price * (tick % 2 === 0 ? 0.0014 : -0.0011);
    coins[idx].price = Math.max(0.0001, coins[idx].price + delta);
    priceEls[idx].textContent = fmtPrice(coins[idx].price);
  }
}, 100);
</script>
</body>
</html>`;
  fs.writeFileSync(path.join(webOut, 'index.html'), webHtml);
}

console.log(
  JSON.stringify({
    ok: true,
    bundlePath,
    bundleBytes: bundleBytes.length,
    bakedPath,
    bakedBytes: bakedBytes.length,
    hbcIdentity: hbcIdentity.toString(16),
  }),
);
