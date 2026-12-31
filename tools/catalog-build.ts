#!/usr/bin/env node
// Builds Signal Engine bundles (`frame.baked` + `app.hbc`/`app.js`) for every migrated
// app in the Brownfield catalog (Norrow Shop, Markets Showcase, React Native Migration,
// React + shadcn/Tailwind Coexistence, and BakeNative Starter).
//
// Usage:
//   node tools/catalog-build.ts --out <dir> [--hermesc <path>] [--width 393] [--height 793]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STYLE_KEY as StyleKey, TAG_ID as Tag, UNIT_POINT } from '../packages/core/src/signal/style-keys.js';
import { computeHbcIdentity, encodeBaked } from '../packages/core/src/signal/baked-format.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}

const outDir = arg('--out', '/tmp/bake_catalog');
const width = Number(arg('--width', '393'));
const height = Number(arg('--height', '793'));
const hermesc = arg('--hermesc', '');

const DISPLAY_FLEX = 0;
const FLEX_ROW = 0;
const FLEX_COL = 1;
const ALIGN_CENTER = 3;
const JUSTIFY_CENTER = 2;
const JUSTIFY_BETWEEN = 3;
const TEXT_CENTER = 1;

fs.mkdirSync(outDir, { recursive: true });

function mkNode(kind, styles, extra: Record<string, any> = {}) {
  return {
    kind,
    styles: styles.map(([k, v]) => [k, v, UNIT_POINT]),
    text: extra.text || '',
    imageSrc: extra.imageSrc || '',
    customPayload: extra.customPayload || '',
    handlers: extra.handlers || 0,
    children: extra.children || [],
  };
}
function mkRad(r) {
  return [
    [StyleKey.borderTopLeftRadius, r],
    [StyleKey.borderTopRightRadius, r],
    [StyleKey.borderBottomRightRadius, r],
    [StyleKey.borderBottomLeftRadius, r],
  ];
}

function writeDirectApp(id, jsSource, bakedTree) {
  const dir = path.join(outDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const jsPath = path.join(dir, 'app.js');
  fs.writeFileSync(jsPath, jsSource);
  let bundleBytes = Buffer.from(jsSource, 'utf8');
  if (hermesc) {
    const hbcPath = path.join(dir, 'app.hbc');
    execFileSync(hermesc, ['-emit-binary', '-O', '-out', hbcPath, jsPath], { stdio: 'inherit' });
    bundleBytes = fs.readFileSync(hbcPath);
  }
  const bakedBytes = encodeBaked(bakedTree, {
    hbcIdentity: computeHbcIdentity(bundleBytes),
    refWidth: width,
    refHeight: height,
  });
  fs.writeFileSync(path.join(dir, 'frame.baked'), bakedBytes);
  return { id, bundleBytes: bundleBytes.length, bakedBytes: bakedBytes.length };
}

function runTool(script, id) {
  const targetDir = path.join(outDir, id);
  const cmdArgs = [
    path.join(__dirname, script),
    '--out',
    targetDir,
    '--width',
    String(width),
    '--height',
    String(height),
  ];
  if (hermesc) cmdArgs.push('--hermesc', hermesc);
  const out = execFileSync(process.execPath, cmdArgs, { encoding: 'utf8' });
  const parsed = JSON.parse(out.trim().split('\n').pop());
  return { id, bundleBytes: parsed.bundleBytes, bakedBytes: parsed.bakedBytes };
}

function buildInteractiveScreen({
  id,
  title,
  subtitle,
  bg,
  cardBg,
  accent,
  textColor,
  mutedColor,
  items,
  counterLabel,
}) {
  const innerW = Math.max(300, width - 32);
  const bakedTree = {
    children: [
      mkNode(
        Tag.View,
        [
          [StyleKey.display, DISPLAY_FLEX],
          [StyleKey.flexDirection, FLEX_COL],
          [StyleKey.width, width],
          [StyleKey.height, height],
          [StyleKey.paddingTop, 20],
          [StyleKey.paddingLeft, 16],
          [StyleKey.paddingRight, 16],
          [StyleKey.gap, 14],
          [StyleKey.backgroundColor, bg],
        ],
        {
          children: [
            mkNode(
              Tag.Text,
              [
                [StyleKey.fontSize, 24],
                [StyleKey.fontWeight, 700],
                [StyleKey.color, textColor],
                [StyleKey.width, innerW],
                [StyleKey.height, 30],
              ],
              { text: title },
            ),
            mkNode(
              Tag.Text,
              [
                [StyleKey.fontSize, 13],
                [StyleKey.fontWeight, 400],
                [StyleKey.color, mutedColor],
                [StyleKey.width, innerW],
                [StyleKey.height, 36],
              ],
              { text: subtitle },
            ),
            mkNode(
              Tag.View,
              [
                [StyleKey.display, DISPLAY_FLEX],
                [StyleKey.flexDirection, FLEX_ROW],
                [StyleKey.alignItems, ALIGN_CENTER],
                [StyleKey.justifyContent, JUSTIFY_BETWEEN],
                [StyleKey.width, innerW],
                [StyleKey.height, 68],
                [StyleKey.paddingLeft, 16],
                [StyleKey.paddingRight, 16],
                [StyleKey.backgroundColor, cardBg],
                ...mkRad(14),
              ],
              {
                children: [
                  mkNode(
                    Tag.Text,
                    [
                      [StyleKey.fontSize, 17],
                      [StyleKey.fontWeight, 600],
                      [StyleKey.color, textColor],
                      [StyleKey.width, innerW - 140],
                      [StyleKey.height, 24],
                    ],
                    { text: `${counterLabel}: 0` },
                  ),
                  mkNode(
                    Tag.View,
                    [
                      [StyleKey.display, DISPLAY_FLEX],
                      [StyleKey.alignItems, ALIGN_CENTER],
                      [StyleKey.justifyContent, JUSTIFY_CENTER],
                      [StyleKey.width, 100],
                      [StyleKey.height, 38],
                      [StyleKey.backgroundColor, accent],
                      ...mkRad(10),
                    ],
                    {
                      handlers: 1,
                      children: [
                        mkNode(
                          Tag.Text,
                          [
                            [StyleKey.fontSize, 14],
                            [StyleKey.fontWeight, 700],
                            [StyleKey.color, 0xffffffff],
                            [StyleKey.textAlign, TEXT_CENTER],
                            [StyleKey.width, 100],
                            [StyleKey.height, 18],
                          ],
                          { text: '+1 Tap' },
                        ),
                      ],
                    },
                  ),
                ],
              },
            ),
            ...items.map((item) =>
              mkNode(
                Tag.View,
                [
                  [StyleKey.display, DISPLAY_FLEX],
                  [StyleKey.flexDirection, FLEX_COL],
                  [StyleKey.width, innerW],
                  [StyleKey.paddingTop, 14],
                  [StyleKey.paddingBottom, 14],
                  [StyleKey.paddingLeft, 16],
                  [StyleKey.paddingRight, 16],
                  [StyleKey.gap, 4],
                  [StyleKey.backgroundColor, cardBg],
                  ...mkRad(14),
                ],
                {
                  children: [
                    mkNode(
                      Tag.Text,
                      [
                        [StyleKey.fontSize, 15],
                        [StyleKey.fontWeight, 600],
                        [StyleKey.color, textColor],
                        [StyleKey.width, innerW - 32],
                        [StyleKey.height, 20],
                      ],
                      { text: item.title },
                    ),
                    mkNode(
                      Tag.Text,
                      [
                        [StyleKey.fontSize, 13],
                        [StyleKey.fontWeight, 400],
                        [StyleKey.color, mutedColor],
                        [StyleKey.width, innerW - 32],
                        [StyleKey.height, 34],
                      ],
                      { text: item.desc },
                    ),
                  ],
                },
              ),
            ),
          ],
        },
      ),
    ],
  };

  const jsSource = `(function() {
  var W = globalThis.__bnViewport ? globalThis.__bnViewport.width : ${width};
  var H = globalThis.__bnViewport ? globalThis.__bnViewport.height : ${height};
  var innerW = Math.max(300, W - 32);
  var items = ${JSON.stringify(items)};
  var root = __bn.root();
  var hyd = __bn.takeHydrationTree ? __bn.takeHydrationTree() : null;
  function st(h, k, v) { __bn.style(h, k, v, 0); }
  function rad(h, r) {
    st(h, ${StyleKey.borderTopLeftRadius}, r); st(h, ${StyleKey.borderTopRightRadius}, r);
    st(h, ${StyleKey.borderBottomRightRadius}, r); st(h, ${StyleKey.borderBottomLeftRadius}, r);
  }
  function claim(parent, cur, kind) {
    if (cur && cur.list && cur.idx < cur.list.length && cur.list[cur.idx].kind === kind) {
      var c = cur.list[cur.idx++];
      return { h: c.h, children: c.children || [] };
    }
    var h = __bn.create(kind);
    __bn.insert(parent, h, null);
    return { h: h, children: [] };
  }
  var rc = { list: hyd ? hyd.children : null, idx: 0 };
  var page = claim(root, rc, ${Tag.View});
  st(page.h, ${StyleKey.display}, ${DISPLAY_FLEX}); st(page.h, ${StyleKey.flexDirection}, ${FLEX_COL});
  st(page.h, ${StyleKey.width}, W); st(page.h, ${StyleKey.height}, H);
  st(page.h, ${StyleKey.paddingTop}, 20); st(page.h, ${StyleKey.paddingLeft}, 16); st(page.h, ${StyleKey.paddingRight}, 16);
  st(page.h, ${StyleKey.gap}, 14); st(page.h, ${StyleKey.backgroundColor}, ${bg});
  var pc = { list: page.children, idx: 0 };

  var t = claim(page.h, pc, ${Tag.Text});
  st(t.h, ${StyleKey.fontSize}, 24); st(t.h, ${StyleKey.fontWeight}, 700); st(t.h, ${StyleKey.color}, ${textColor});
  st(t.h, ${StyleKey.width}, innerW); st(t.h, ${StyleKey.height}, 30);
  __bn.text(t.h, ${JSON.stringify(title)});

  var sub = claim(page.h, pc, ${Tag.Text});
  st(sub.h, ${StyleKey.fontSize}, 13); st(sub.h, ${StyleKey.fontWeight}, 400); st(sub.h, ${StyleKey.color}, ${mutedColor});
  st(sub.h, ${StyleKey.width}, innerW); st(sub.h, ${StyleKey.height}, 36);
  __bn.text(sub.h, ${JSON.stringify(subtitle)});

  var card = claim(page.h, pc, ${Tag.View});
  st(card.h, ${StyleKey.display}, ${DISPLAY_FLEX}); st(card.h, ${StyleKey.flexDirection}, ${FLEX_ROW});
  st(card.h, ${StyleKey.alignItems}, ${ALIGN_CENTER}); st(card.h, ${StyleKey.justifyContent}, ${JUSTIFY_BETWEEN});
  st(card.h, ${StyleKey.width}, innerW); st(card.h, ${StyleKey.height}, 68);
  st(card.h, ${StyleKey.paddingLeft}, 16); st(card.h, ${StyleKey.paddingRight}, 16);
  st(card.h, ${StyleKey.backgroundColor}, ${cardBg}); rad(card.h, 14);
  var cc = { list: card.children, idx: 0 };

  var cntTxt = claim(card.h, cc, ${Tag.Text});
  st(cntTxt.h, ${StyleKey.fontSize}, 17); st(cntTxt.h, ${StyleKey.fontWeight}, 600); st(cntTxt.h, ${StyleKey.color}, ${textColor});
  st(cntTxt.h, ${StyleKey.width}, innerW - 140); st(cntTxt.h, ${StyleKey.height}, 24);
  __bn.text(cntTxt.h, ${JSON.stringify(`${counterLabel}: 0`)});

  var btn = claim(card.h, cc, ${Tag.View});
  st(btn.h, ${StyleKey.display}, ${DISPLAY_FLEX}); st(btn.h, ${StyleKey.alignItems}, ${ALIGN_CENTER}); st(btn.h, ${StyleKey.justifyContent}, ${JUSTIFY_CENTER});
  st(btn.h, ${StyleKey.width}, 100); st(btn.h, ${StyleKey.height}, 38);
  st(btn.h, ${StyleKey.backgroundColor}, ${accent}); rad(btn.h, 10);
  __bn.handlers(btn.h, 1);
  var bc = { list: btn.children, idx: 0 };
  var btnTxt = claim(btn.h, bc, ${Tag.Text});
  st(btnTxt.h, ${StyleKey.fontSize}, 14); st(btnTxt.h, ${StyleKey.fontWeight}, 700); st(btnTxt.h, ${StyleKey.color}, 0xFFFFFFFF);
  st(btnTxt.h, ${StyleKey.textAlign}, ${TEXT_CENTER}); st(btnTxt.h, ${StyleKey.width}, 100); st(btnTxt.h, ${StyleKey.height}, 18);
  __bn.text(btnTxt.h, '+1 Tap');

  for (var i = 0; i < items.length; i++) {
    var row = claim(page.h, pc, ${Tag.View});
    st(row.h, ${StyleKey.display}, ${DISPLAY_FLEX}); st(row.h, ${StyleKey.flexDirection}, ${FLEX_COL});
    st(row.h, ${StyleKey.width}, innerW);
    st(row.h, ${StyleKey.paddingTop}, 14); st(row.h, ${StyleKey.paddingBottom}, 14);
    st(row.h, ${StyleKey.paddingLeft}, 16); st(row.h, ${StyleKey.paddingRight}, 16);
    st(row.h, ${StyleKey.gap}, 4); st(row.h, ${StyleKey.backgroundColor}, ${cardBg}); rad(row.h, 14);
    var ic = { list: row.children, idx: 0 };
    var it = claim(row.h, ic, ${Tag.Text});
    st(it.h, ${StyleKey.fontSize}, 15); st(it.h, ${StyleKey.fontWeight}, 600); st(it.h, ${StyleKey.color}, ${textColor});
    st(it.h, ${StyleKey.width}, innerW - 32); st(it.h, ${StyleKey.height}, 20);
    __bn.text(it.h, items[i].title);
    var idesc = claim(row.h, ic, ${Tag.Text});
    st(idesc.h, ${StyleKey.fontSize}, 13); st(idesc.h, ${StyleKey.fontWeight}, 400); st(idesc.h, ${StyleKey.color}, ${mutedColor});
    st(idesc.h, ${StyleKey.width}, innerW - 32); st(idesc.h, ${StyleKey.height}, 34);
    __bn.text(idesc.h, items[i].desc);
  }

  var count = 0;
  var btnKey = __bn.key(btn.h);
  globalThis.__bnDispatch = function(nodeKey, type) {
    if (type === 'press' && nodeKey === btnKey) {
      count++;
      __bn.text(cntTxt.h, ${JSON.stringify(counterLabel + ': ')} + count);
      __bn.commit();
      return true;
    }
    return false;
  };
  __bn.commit();
})();`;

  return writeDirectApp(id, jsSource, bakedTree);
}

const results = [
  runTool('norrow-demo-build.ts', 'norrow'),
  runTool('bench-build.ts', 'showcase'),
  buildInteractiveScreen({
    id: 'rn-migration',
    title: 'React Native Migration',
    subtitle:
      'View, Text, Pressable, StyleSheet, List, Switch and TextInput from the React package.',
    bg: 0xfff8fafc,
    cardBg: 0xffffffff,
    accent: 0xff2563eb,
    textColor: 0xff0f172a,
    mutedColor: 0xff64748b,
    counterLabel: 'RN Pressable taps',
    items: [
      {
        title: '1st-class inline style & arrays',
        desc: 'Numeric StyleKey direct writes with [styles.a, active && styles.b] and RN shorthands.',
      },
      {
        title: 'StyleSheet.create / flatten / hairlineWidth',
        desc: 'Zero CSS parsing overhead; coexists with className CSS cascade.',
      },
      {
        title: 'List with native row recycling',
        desc: 'Maps directly to UICollectionView, RecyclerView, and GPUI virtual list.',
      },
    ],
  }),
  buildInteractiveScreen({
    id: 'react-shadcn',
    title: 'React + shadcn / Tailwind',
    subtitle: 'Web HTML tags (div/span/button) and RN <View> coexisting side by side in one Direct screen.',
    bg: 0xff09090b,
    cardBg: 0xff18181b,
    accent: 0xff10b981,
    textColor: 0xfffafafa,
    mutedColor: 0xffa1a1aa,
    counterLabel: 'Button clicks',
    items: [
      {
        title: 'Tag-aware layout defaults',
        desc: '<View> uses flex column + border-box; <div> preserves Web display: block.',
      },
      {
        title: 'Direct CSS cascade + inline override',
        desc: 'Tailwind utility rules parsed in Rust bake-css with inline style priority.',
      },
      {
        title: 'Zero-view cold-start adoption',
        desc: 'Baked first screen draws before Hermes starts and adopts with 0 new views.',
      },
    ],
  }),
  buildInteractiveScreen({
    id: 'starter',
    title: 'BakeNative Starter',
    subtitle: 'Direct Hermes JSI NativeState + Taffy layout + fixed-box zero-layout text updates.',
    bg: 0xffffffff,
    cardBg: 0xfff4f4f5,
    accent: 0xff111111,
    textColor: 0xff111111,
    mutedColor: 0xff71717a,
    counterLabel: 'Counter',
    items: [
      {
        title: 'Fixed-box <Text> fast path',
        desc: 'Updates text in place with layoutMs = 0.000 ms on live data ticks.',
      },
      {
        title: 'OTA Hermes bytecode',
        desc: 'Ships verified HBC bundles with 64-bit identity match against frame.baked.',
      },
      {
        title: 'One engine, 5 platforms',
        desc: 'Web DOM, iOS Signal UIKit, Android RecyclerView, macOS Metal & Windows DX11.',
      },
    ],
  }),
];

console.log(JSON.stringify({ ok: true, count: results.length, bundles: results }, null, 2));
