#!/usr/bin/env node
// Generates pixel-matched Norrow shop Direct bundles (`app.js`, `app.hbc`, `frame.baked`)
// and optional Web HTML (`--web-out`) using the real product photography and SVG icons from
// `examples/norrow/src/`.
//
// Usage:
//   node tools/norrow-demo-build.ts --out /tmp/bake_norrow [--web-out /tmp/bake_norrow_web] [--hermesc /path/to/hermesc] [--width 393] [--height 852]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STYLE_KEY as StyleKey, TAG_ID as Tag, UNIT_POINT } from '../packages/core/src/signal/style-keys.js';
import { computeHbcIdentity, encodeBaked } from '../packages/core/src/signal/baked-format.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const imgDir = path.join(repoRoot, 'examples/norrow/src/images');

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}

const outDir = arg('--out', '/tmp/bake_norrow');
const webOut = arg('--web-out', '');
const width = Number(arg('--width', '393'));
const height = Number(arg('--height', '852'));
const hermesc = arg('--hermesc', '');

// Canonical bake-core enum values (from packages/core/src/signal/style-keys.js)
const DISPLAY_FLEX = 0;
const FLEX_ROW = 0;
const FLEX_COL = 1;
const ALIGN_CENTER = 3;
const JUSTIFY_CENTER = 2;
const JUSTIFY_BETWEEN = 3;
const OVERFLOW_SCROLL = 2;
const TEXT_LEFT = 0;
const TEXT_CENTER = 1;
const TEXT_RIGHT = 2;

function loadPhotoDataUri(name) {
  const buf = fs.readFileSync(path.join(imgDir, `${name}.jpg`));
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

const PHOTO_KEYS = [
  'hero',
  'mug',
  'sneaker',
  'headphones',
  'lamp',
  'tote',
  'watch',
  'backpack',
  'candle',
  'glasses',
  'chair',
  'plant',
  'bottle',
];
const PHOTOS = Object.fromEntries(PHOTO_KEYS.map((k) => [k, loadPhotoDataUri(k)]));

const SVG_SEARCH = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#71717a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>`;
const SVG_REFRESH = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 4v5h-5"/></svg>`;
const SVG_BAG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1 12H6z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/></svg>`;
const SVG_TRUCK = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5h11v10H3z"/><path d="M14 10h4l3 3v3.5h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/></svg>`;

const CAT_SVGS = {
  lamp: `<svg width="36" height="36" viewBox="0 0 64 64" fill="none" stroke="#18181b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h20l6 16H16z"/><path d="M32 28v20"/><path d="M22 52h20"/></svg>`,
  tote: `<svg width="36" height="36" viewBox="0 0 64 64" fill="none" stroke="#18181b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 24h36l-3 30H17z"/><path d="M24 24v-6a8 8 0 0 1 16 0v6"/></svg>`,
  headphones: `<svg width="36" height="36" viewBox="0 0 64 64" fill="none" stroke="#18181b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 40v-8a18 18 0 0 1 36 0v8"/><rect x="10" y="38" width="10" height="16" rx="4"/><rect x="44" y="38" width="10" height="16" rx="4"/></svg>`,
  backpack: `<svg width="36" height="36" viewBox="0 0 64 64" fill="none" stroke="#18181b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18 22a10 10 0 0 1 10-10h8a10 10 0 0 1 10 10v32H18z"/><path d="M24 38h16v10H24z"/><path d="M28 12V8h8v4"/></svg>`,
};

const CATEGORIES = [
  { id: 'home', label: 'Home', art: 'lamp' },
  { id: 'wear', label: 'Wear', art: 'tote' },
  { id: 'tech', label: 'Tech', art: 'headphones' },
  { id: 'outdoor', label: 'Outdoor', art: 'backpack' },
];

const POPULAR = [
  { name: 'Utility mug', maker: 'Ashby Goods', price: '$17', was: '', art: 'mug' },
  { name: 'Travel sneaker', maker: 'Verne Supply', price: '$134', was: '', art: 'sneaker' },
  { name: 'Studio headphones', maker: 'Halden & Co', price: '$162', was: '$190', art: 'headphones' },
  { name: 'Classic desk lamp', maker: 'Pell Studio', price: '$89', was: '', art: 'lamp' },
  { name: 'Everyday tote', maker: 'Oakline', price: '$42', was: '', art: 'tote' },
  { name: 'Heritage watch', maker: 'Tamsin Works', price: '$218', was: '$250', art: 'watch' },
  { name: 'Field backpack', maker: 'Verne Supply', price: '$110', was: '', art: 'backpack' },
  { name: 'Stoneware candle', maker: 'Ashby Goods', price: '$28', was: '', art: 'candle' },
  { name: 'Compact sunglasses', maker: 'Oakline', price: '$95', was: '', art: 'glasses' },
  { name: 'Weekend stool', maker: 'Pell Studio', price: '$140', was: '', art: 'chair' },
  { name: 'Linen planter', maker: 'Halden & Co', price: '$36', was: '', art: 'plant' },
  { name: 'Soft bottle', maker: 'Tamsin Works', price: '$32', was: '', art: 'bottle' },
];

const contentW = Math.min(540, Math.max(320, width - 32));
const sidePad = Math.max(16, Math.floor((width - contentW) / 2));
const tabW = Math.floor(contentW / 3);
const catGap = 10;
const catW = Math.floor((contentW - catGap * 3) / 4);
const cardGap = 14;
const cardW = Math.floor((contentW - cardGap) / 2);
const cardImgH = Math.round(cardW * 0.88);
const hdrH = 98;
const scrollH = Math.max(300, height - hdrH);

const jsSource = `(function() {
  var W = globalThis.__bnViewport ? globalThis.__bnViewport.width : ${width};
  var H = globalThis.__bnViewport ? globalThis.__bnViewport.height : ${height};
  var contentW = Math.min(540, Math.max(320, W - 32));
  var sidePad = Math.max(16, Math.floor((W - contentW) / 2));
  var tabW = Math.floor(contentW / 3);
  var catGap = 10;
  var catW = Math.floor((contentW - catGap * 3) / 4);
  var cardGap = 14;
  var cardW = Math.floor((contentW - cardGap) / 2);
  var cardImgH = Math.round(cardW * 0.88);
  var hdrH = 98;
  var scrollH = Math.max(300, H - hdrH);

  var PHOTOS = ${JSON.stringify(PHOTOS)};
  var SVG_SEARCH = ${JSON.stringify(SVG_SEARCH)};
  var SVG_REFRESH = ${JSON.stringify(SVG_REFRESH)};
  var SVG_BAG = ${JSON.stringify(SVG_BAG)};
  var SVG_TRUCK = ${JSON.stringify(SVG_TRUCK)};
  var CAT_SVGS = ${JSON.stringify(CAT_SVGS)};
  var CATEGORIES = ${JSON.stringify(CATEGORIES)};
  var POPULAR = ${JSON.stringify(POPULAR)};

  var SK_DISPLAY = ${StyleKey.display};
  var SK_FLEX_DIR = ${StyleKey.flexDirection};
  var SK_ALIGN_ITEMS = ${StyleKey.alignItems};
  var SK_JUSTIFY = ${StyleKey.justifyContent};
  var SK_W = ${StyleKey.width};
  var SK_H = ${StyleKey.height};
  var SK_PT = ${StyleKey.paddingTop};
  var SK_PR = ${StyleKey.paddingRight};
  var SK_PB = ${StyleKey.paddingBottom};
  var SK_PL = ${StyleKey.paddingLeft};
  var SK_MT = ${StyleKey.marginTop};
  var SK_BG = ${StyleKey.backgroundColor};
  var SK_COLOR = ${StyleKey.color};
  var SK_FS = ${StyleKey.fontSize};
  var SK_FW = ${StyleKey.fontWeight};
  var SK_TA = ${StyleKey.textAlign};
  var SK_RTL = ${StyleKey.borderTopLeftRadius};
  var SK_RTR = ${StyleKey.borderTopRightRadius};
  var SK_RBR = ${StyleKey.borderBottomRightRadius};
  var SK_RBL = ${StyleKey.borderBottomLeftRadius};
  var SK_BW = ${StyleKey.borderWidth}, SK_BS = ${StyleKey.borderStyle};
  var SK_BBW = ${StyleKey.borderBottomWidth};
  var SK_BC = ${StyleKey.borderColor};
  var SK_GAP = ${StyleKey.gap};
  var SK_OV = ${StyleKey.overflow};

  var TAG_VIEW = ${Tag.View};
  var TAG_TEXT = ${Tag.Text};
  var TAG_SCROLL = ${Tag.ScrollView};
  var TAG_IMAGE = ${Tag.Image};
  var TAG_SVG = ${Tag.Svg};

  function st(h, k, v) { __bn.style(h, k, v, 0); }
  function rad(h, r) { st(h, SK_RTL, r); st(h, SK_RTR, r); st(h, SK_RBR, r); st(h, SK_RBL, r); }

  var root = __bn.root();
  var hyd = __bn.takeHydrationTree ? __bn.takeHydrationTree() : null;
  var adoptedCount = 0;

  function claim(parent, cursor, kind) {
    if (cursor && cursor.list && cursor.idx < cursor.list.length) {
      var cand = cursor.list[cursor.idx];
      if (cand && cand.kind === kind) {
        cursor.idx++;
        adoptedCount++;
        return { h: cand.h, children: cand.children || [] };
      }
    }
    var h = __bn.create(kind);
    __bn.insert(parent, h, null);
    return { h: h, children: [] };
  }

  var rootCur = { list: hyd ? hyd.children : null, idx: 0 };

  var page = claim(root, rootCur, TAG_VIEW);
  st(page.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(page.h, SK_FLEX_DIR, ${FLEX_COL});
  st(page.h, SK_W, W);
  st(page.h, SK_H, H);
  st(page.h, SK_BG, 0xFFFFFFFF);
  var pageCur = { list: page.children, idx: 0 };

  var hdr = claim(page.h, pageCur, TAG_VIEW);
  st(hdr.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(hdr.h, SK_FLEX_DIR, ${FLEX_COL});
  st(hdr.h, SK_W, W);
  st(hdr.h, SK_H, hdrH);
  st(hdr.h, SK_BG, 0xFFFFFFFF);
  st(hdr.h, SK_PT, 14);
  st(hdr.h, SK_PL, sidePad);
  st(hdr.h, SK_PR, sidePad);
  var hdrCur = { list: hdr.children, idx: 0 };

  var brandRow = claim(hdr.h, hdrCur, TAG_VIEW);
  st(brandRow.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(brandRow.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(brandRow.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(brandRow.h, SK_JUSTIFY, ${JUSTIFY_BETWEEN});
  st(brandRow.h, SK_W, contentW);
  st(brandRow.h, SK_H, 36);
  var brandCur = { list: brandRow.children, idx: 0 };

  var brandTitle = claim(brandRow.h, brandCur, TAG_TEXT);
  st(brandTitle.h, SK_FS, 24);
  st(brandTitle.h, SK_FW, 700);
  st(brandTitle.h, SK_COLOR, 0xFF111111);
  st(brandTitle.h, SK_W, 160);
  st(brandTitle.h, SK_H, 32);
  __bn.text(brandTitle.h, 'Norrow');

  var hdrIcons = claim(brandRow.h, brandCur, TAG_VIEW);
  st(hdrIcons.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(hdrIcons.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(hdrIcons.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(hdrIcons.h, SK_GAP, 10);
  var iconsCur = { list: hdrIcons.children, idx: 0 };

  var btnRef = claim(hdrIcons.h, iconsCur, TAG_VIEW);
  st(btnRef.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(btnRef.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(btnRef.h, SK_JUSTIFY, ${JUSTIFY_CENTER});
  st(btnRef.h, SK_W, 34);
  st(btnRef.h, SK_H, 34);
  st(btnRef.h, SK_BG, 0xFFF4F4F5);
  rad(btnRef.h, 17);
  var refCur = { list: btnRef.children, idx: 0 };
  var refSvg = claim(btnRef.h, refCur, TAG_SVG);
  st(refSvg.h, SK_W, 18);
  st(refSvg.h, SK_H, 18);
  __bn.customPayload(refSvg.h, SVG_REFRESH);

  var btnBag = claim(hdrIcons.h, iconsCur, TAG_VIEW);
  st(btnBag.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(btnBag.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(btnBag.h, SK_JUSTIFY, ${JUSTIFY_CENTER});
  st(btnBag.h, SK_W, 34);
  st(btnBag.h, SK_H, 34);
  st(btnBag.h, SK_BG, 0xFFF4F4F5);
  rad(btnBag.h, 17);
  var bagCur = { list: btnBag.children, idx: 0 };
  var bagSvg = claim(btnBag.h, bagCur, TAG_SVG);
  st(bagSvg.h, SK_W, 18);
  st(bagSvg.h, SK_H, 18);
  __bn.customPayload(bagSvg.h, SVG_BAG);

  var tabsRow = claim(hdr.h, hdrCur, TAG_VIEW);
  st(tabsRow.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(tabsRow.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(tabsRow.h, SK_W, contentW);
  st(tabsRow.h, SK_H, 42);
  st(tabsRow.h, SK_MT, 6);
  var tabsCur = { list: tabsRow.children, idx: 0 };

  var tabLabels = ['Shop', 'Browse', 'Orders'];
  var tabBoxes = [];
  var tabTexts = [];
  var tabBars = [];
  var activeTab = 0;

  for (var ti = 0; ti < 3; ti++) {
    var tb = claim(tabsRow.h, tabsCur, TAG_VIEW);
    st(tb.h, SK_DISPLAY, ${DISPLAY_FLEX});
    st(tb.h, SK_FLEX_DIR, ${FLEX_COL});
    st(tb.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
    st(tb.h, SK_JUSTIFY, ${JUSTIFY_BETWEEN});
    st(tb.h, SK_W, tabW);
    st(tb.h, SK_H, 42);
    st(tb.h, SK_PT, 10);
    __bn.handlers(tb.h, 1);
    var tbCur = { list: tb.children, idx: 0 };
    var tt = claim(tb.h, tbCur, TAG_TEXT);
    st(tt.h, SK_FS, 14);
    st(tt.h, SK_FW, ti === 0 ? 600 : 500);
    st(tt.h, SK_COLOR, ti === 0 ? 0xFF111111 : 0xFF71717A);
    st(tt.h, SK_TA, ${TEXT_CENTER});
    st(tt.h, SK_W, tabW);
    st(tt.h, SK_H, 20);
    __bn.text(tt.h, tabLabels[ti]);
    var tbar = claim(tb.h, tbCur, TAG_VIEW);
    st(tbar.h, SK_W, tabW);
    st(tbar.h, SK_H, 2);
    st(tbar.h, SK_BG, ti === 0 ? 0xFF111111 : 0xFFE4E4E7);
    tabBoxes.push(tb.h);
    tabTexts.push(tt.h);
    tabBars.push(tbar.h);
  }

  var scroll = claim(page.h, pageCur, TAG_SCROLL);
  st(scroll.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(scroll.h, SK_FLEX_DIR, ${FLEX_COL});
  st(scroll.h, SK_W, W);
  st(scroll.h, SK_H, scrollH);
  st(scroll.h, SK_OV, ${OVERFLOW_SCROLL});
  st(scroll.h, SK_BG, 0xFFFFFFFF);
  var scrollCur = { list: scroll.children, idx: 0 };

  var inner = claim(scroll.h, scrollCur, TAG_VIEW);
  st(inner.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(inner.h, SK_FLEX_DIR, ${FLEX_COL});
  st(inner.h, SK_W, W);
  st(inner.h, SK_PT, 14);
  st(inner.h, SK_PB, 36);
  st(inner.h, SK_PL, sidePad);
  st(inner.h, SK_PR, sidePad);
  st(inner.h, SK_GAP, 16);
  var innerCur = { list: inner.children, idx: 0 };

  var search = claim(inner.h, innerCur, TAG_VIEW);
  st(search.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(search.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(search.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(search.h, SK_W, contentW);
  st(search.h, SK_H, 42);
  st(search.h, SK_PL, 14);
  st(search.h, SK_PR, 14);
  st(search.h, SK_GAP, 10);
  st(search.h, SK_BG, 0xFFF4F4F5);
  rad(search.h, 12);
  var searchCur = { list: search.children, idx: 0 };

  var searchSvg = claim(search.h, searchCur, TAG_SVG);
  st(searchSvg.h, SK_W, 16);
  st(searchSvg.h, SK_H, 16);
  __bn.customPayload(searchSvg.h, SVG_SEARCH);

  var searchTxt = claim(search.h, searchCur, TAG_TEXT);
  st(searchTxt.h, SK_FS, 14);
  st(searchTxt.h, SK_FW, 400);
  st(searchTxt.h, SK_COLOR, 0xFF71717A);
  st(searchTxt.h, SK_W, contentW - 60);
  st(searchTxt.h, SK_H, 20);
  __bn.text(searchTxt.h, 'Search 3,000 products');

  var banner = claim(inner.h, innerCur, TAG_VIEW);
  st(banner.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(banner.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(banner.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(banner.h, SK_JUSTIFY, ${JUSTIFY_BETWEEN});
  st(banner.h, SK_W, contentW);
  st(banner.h, SK_H, 156);
  st(banner.h, SK_PT, 14);
  st(banner.h, SK_PB, 14);
  st(banner.h, SK_PL, 18);
  st(banner.h, SK_PR, 14);
  st(banner.h, SK_BG, 0xFF111111);
  rad(banner.h, 16);
  var bannerCur = { list: banner.children, idx: 0 };

  var bannerLeft = claim(banner.h, bannerCur, TAG_VIEW);
  st(bannerLeft.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(bannerLeft.h, SK_FLEX_DIR, ${FLEX_COL});
  st(bannerLeft.h, SK_W, contentW - 148);
  st(bannerLeft.h, SK_GAP, 6);
  var blCur = { list: bannerLeft.children, idx: 0 };

  var eyebrow = claim(bannerLeft.h, blCur, TAG_TEXT);
  st(eyebrow.h, SK_FS, 10);
  st(eyebrow.h, SK_FW, 600);
  st(eyebrow.h, SK_COLOR, 0xFFA1A1AA);
  st(eyebrow.h, SK_W, contentW - 148);
  st(eyebrow.h, SK_H, 14);
  __bn.text(eyebrow.h, 'THE WINTER EDIT');

  var heroTitle = claim(bannerLeft.h, blCur, TAG_TEXT);
  st(heroTitle.h, SK_FS, 19);
  st(heroTitle.h, SK_FW, 700);
  st(heroTitle.h, SK_COLOR, 0xFFFFFFFF);
  st(heroTitle.h, SK_W, contentW - 148);
  st(heroTitle.h, SK_H, 48);
  __bn.text(heroTitle.h, 'Warm layers, made to last.');

  var ctaBtn = claim(bannerLeft.h, blCur, TAG_VIEW);
  st(ctaBtn.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(ctaBtn.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(ctaBtn.h, SK_JUSTIFY, ${JUSTIFY_CENTER});
  st(ctaBtn.h, SK_W, 114);
  st(ctaBtn.h, SK_H, 32);
  st(ctaBtn.h, SK_MT, 4);
  st(ctaBtn.h, SK_BG, 0xFFFFFFFF);
  rad(ctaBtn.h, 16);
  var ctaCur = { list: ctaBtn.children, idx: 0 };
  var ctaTxt = claim(ctaBtn.h, ctaCur, TAG_TEXT);
  st(ctaTxt.h, SK_FS, 12);
  st(ctaTxt.h, SK_FW, 600);
  st(ctaTxt.h, SK_COLOR, 0xFF111111);
  st(ctaTxt.h, SK_TA, ${TEXT_CENTER});
  st(ctaTxt.h, SK_W, 114);
  st(ctaTxt.h, SK_H, 16);
  __bn.text(ctaTxt.h, 'Shop the edit');

  var heroImg = claim(banner.h, bannerCur, TAG_IMAGE);
  st(heroImg.h, SK_W, 104);
  st(heroImg.h, SK_H, 128);
  rad(heroImg.h, 10);
  __bn.image(heroImg.h, PHOTOS.hero);

  var catsRow = claim(inner.h, innerCur, TAG_VIEW);
  st(catsRow.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(catsRow.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(catsRow.h, SK_W, contentW);
  st(catsRow.h, SK_GAP, catGap);
  var catsCur = { list: catsRow.children, idx: 0 };

  for (var ci = 0; ci < CATEGORIES.length; ci++) {
    var cat = CATEGORIES[ci];
    var catCol = claim(catsRow.h, catsCur, TAG_VIEW);
    st(catCol.h, SK_DISPLAY, ${DISPLAY_FLEX});
    st(catCol.h, SK_FLEX_DIR, ${FLEX_COL});
    st(catCol.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
    st(catCol.h, SK_W, catW);
    st(catCol.h, SK_GAP, 6);
    var ccCur = { list: catCol.children, idx: 0 };

    var tile = claim(catCol.h, ccCur, TAG_VIEW);
    st(tile.h, SK_DISPLAY, ${DISPLAY_FLEX});
    st(tile.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
    st(tile.h, SK_JUSTIFY, ${JUSTIFY_CENTER});
    st(tile.h, SK_W, catW);
    st(tile.h, SK_H, 68);
    st(tile.h, SK_BG, 0xFFF4F4F5);
    rad(tile.h, 12);
    var tileCur = { list: tile.children, idx: 0 };

    var catSvg = claim(tile.h, tileCur, TAG_SVG);
    st(catSvg.h, SK_W, 34);
    st(catSvg.h, SK_H, 34);
    __bn.customPayload(catSvg.h, CAT_SVGS[cat.art]);

    var catLbl = claim(catCol.h, ccCur, TAG_TEXT);
    st(catLbl.h, SK_FS, 12);
    st(catLbl.h, SK_FW, 500);
    st(catLbl.h, SK_COLOR, 0xFF18181B);
    st(catLbl.h, SK_TA, ${TEXT_CENTER});
    st(catLbl.h, SK_W, catW);
    st(catLbl.h, SK_H, 16);
    __bn.text(catLbl.h, cat.label);
  }

  var secHead = claim(inner.h, innerCur, TAG_VIEW);
  st(secHead.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(secHead.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(secHead.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(secHead.h, SK_JUSTIFY, ${JUSTIFY_BETWEEN});
  st(secHead.h, SK_W, contentW);
  st(secHead.h, SK_H, 38);
  var secCur = { list: secHead.children, idx: 0 };

  var secLeft = claim(secHead.h, secCur, TAG_VIEW);
  st(secLeft.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(secLeft.h, SK_FLEX_DIR, ${FLEX_COL});
  st(secLeft.h, SK_W, contentW - 80);
  var slCur = { list: secLeft.children, idx: 0 };

  var secTitle = claim(secLeft.h, slCur, TAG_TEXT);
  st(secTitle.h, SK_FS, 17);
  st(secTitle.h, SK_FW, 700);
  st(secTitle.h, SK_COLOR, 0xFF111111);
  st(secTitle.h, SK_W, contentW - 80);
  st(secTitle.h, SK_H, 22);
  __bn.text(secTitle.h, 'Popular this week');

  var secSub = claim(secLeft.h, slCur, TAG_TEXT);
  st(secSub.h, SK_FS, 12);
  st(secSub.h, SK_FW, 400);
  st(secSub.h, SK_COLOR, 0xFF71717A);
  st(secSub.h, SK_W, contentW - 80);
  st(secSub.h, SK_H, 16);
  __bn.text(secSub.h, 'Updated 5 min ago');

  var seeAll = claim(secHead.h, secCur, TAG_TEXT);
  st(seeAll.h, SK_FS, 13);
  st(seeAll.h, SK_FW, 600);
  st(seeAll.h, SK_COLOR, 0xFF111111);
  st(seeAll.h, SK_TA, ${TEXT_RIGHT});
  st(seeAll.h, SK_W, 64);
  st(seeAll.h, SK_H, 18);
  __bn.text(seeAll.h, 'See all');

  for (var ri = 0; ri < POPULAR.length; ri += 2) {
    var row = claim(inner.h, innerCur, TAG_VIEW);
    st(row.h, SK_DISPLAY, ${DISPLAY_FLEX});
    st(row.h, SK_FLEX_DIR, ${FLEX_ROW});
    st(row.h, SK_W, contentW);
    st(row.h, SK_GAP, cardGap);
    var rowCur = { list: row.children, idx: 0 };

    for (var col = 0; col < 2; col++) {
      var p = POPULAR[ri + col];
      if (!p) continue;
      var card = claim(row.h, rowCur, TAG_VIEW);
      st(card.h, SK_DISPLAY, ${DISPLAY_FLEX});
      st(card.h, SK_FLEX_DIR, ${FLEX_COL});
      st(card.h, SK_W, cardW);
      st(card.h, SK_GAP, 4);
      var cardCur = { list: card.children, idx: 0 };

      var pImg = claim(card.h, cardCur, TAG_IMAGE);
      st(pImg.h, SK_W, cardW);
      st(pImg.h, SK_H, cardImgH);
      st(pImg.h, SK_BG, 0xFFF4F4F5);
      rad(pImg.h, 12);
      __bn.image(pImg.h, PHOTOS[p.art]);

      var pName = claim(card.h, cardCur, TAG_TEXT);
      st(pName.h, SK_FS, 14);
      st(pName.h, SK_FW, 600);
      st(pName.h, SK_COLOR, 0xFF111111);
      st(pName.h, SK_W, cardW);
      st(pName.h, SK_H, 19);
      st(pName.h, SK_MT, 4);
      __bn.text(pName.h, p.name);

      var pMaker = claim(card.h, cardCur, TAG_TEXT);
      st(pMaker.h, SK_FS, 12);
      st(pMaker.h, SK_FW, 400);
      st(pMaker.h, SK_COLOR, 0xFF71717A);
      st(pMaker.h, SK_W, cardW);
      st(pMaker.h, SK_H, 16);
      __bn.text(pMaker.h, p.maker);

      var pPrice = claim(card.h, cardCur, TAG_TEXT);
      st(pPrice.h, SK_FS, 14);
      st(pPrice.h, SK_FW, 700);
      st(pPrice.h, SK_COLOR, 0xFF111111);
      st(pPrice.h, SK_W, cardW);
      st(pPrice.h, SK_H, 19);
      st(pPrice.h, SK_MT, 2);
      __bn.text(pPrice.h, p.was ? p.price + '  was ' + p.was : p.price);
    }
  }

  var perk = claim(inner.h, innerCur, TAG_VIEW);
  st(perk.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(perk.h, SK_FLEX_DIR, ${FLEX_ROW});
  st(perk.h, SK_ALIGN_ITEMS, ${ALIGN_CENTER});
  st(perk.h, SK_W, contentW);
  st(perk.h, SK_H, 64);
  st(perk.h, SK_PL, 16);
  st(perk.h, SK_PR, 16);
  st(perk.h, SK_GAP, 14);
  st(perk.h, SK_BG, 0xFFFAFAFA);
  st(perk.h, SK_BW, 1); st(perk.h, SK_BS, 0);
  st(perk.h, SK_BC, 0xFFE4E4E7);
  rad(perk.h, 14);
  var perkCur = { list: perk.children, idx: 0 };

  var truckSvg = claim(perk.h, perkCur, TAG_SVG);
  st(truckSvg.h, SK_W, 22);
  st(truckSvg.h, SK_H, 22);
  __bn.customPayload(truckSvg.h, SVG_TRUCK);

  var perkCol = claim(perk.h, perkCur, TAG_VIEW);
  st(perkCol.h, SK_DISPLAY, ${DISPLAY_FLEX});
  st(perkCol.h, SK_FLEX_DIR, ${FLEX_COL});
  st(perkCol.h, SK_W, contentW - 72);
  var pcCur = { list: perkCol.children, idx: 0 };

  var perkTitle = claim(perkCol.h, pcCur, TAG_TEXT);
  st(perkTitle.h, SK_FS, 14);
  st(perkTitle.h, SK_FW, 600);
  st(perkTitle.h, SK_COLOR, 0xFF111111);
  st(perkTitle.h, SK_W, contentW - 72);
  st(perkTitle.h, SK_H, 19);
  __bn.text(perkTitle.h, 'Free delivery over $50');

  var perkSub = claim(perkCol.h, pcCur, TAG_TEXT);
  st(perkSub.h, SK_FS, 12);
  st(perkSub.h, SK_FW, 400);
  st(perkSub.h, SK_COLOR, 0xFF71717A);
  st(perkSub.h, SK_W, contentW - 72);
  st(perkSub.h, SK_H, 16);
  __bn.text(perkSub.h, 'Returns are free within 30 days');

  globalThis.__bnDispatch = function(nodeKey, eventType) {
    if (eventType !== 'press') return false;
    for (var k = 0; k < 3; k++) {
      if (__bn.key(tabBoxes[k]) === nodeKey) {
        activeTab = k;
        for (var j = 0; j < 3; j++) {
          st(tabBars[j], SK_BG, j === activeTab ? 0xFF111111 : 0xFFE4E4E7);
          st(tabTexts[j], SK_FW, j === activeTab ? 600 : 500);
          st(tabTexts[j], SK_COLOR, j === activeTab ? 0xFF111111 : 0xFF71717A);
        }
        __bn.text(secTitle.h, activeTab === 0 ? 'Popular this week' : activeTab === 1 ? 'Browse 3,000 products' : 'Recent orders');
        __bn.commit();
        return true;
      }
    }
    return false;
  };

  __bn.commit();
  globalThis.__bnNorrowStats = { adoptedCount: adoptedCount };
})();
`;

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
const solidLine = (c) => [[StyleKey.borderWidth, 1], [StyleKey.borderStyle, 0], [StyleKey.borderColor, c]];
function mkRad(r) {
  return [
    [StyleKey.borderTopLeftRadius, r],
    [StyleKey.borderTopRightRadius, r],
    [StyleKey.borderBottomRightRadius, r],
    [StyleKey.borderBottomLeftRadius, r],
  ];
}

const catNodes = CATEGORIES.map((cat) =>
  mkNode(
    Tag.View,
    [
      [StyleKey.display, DISPLAY_FLEX],
      [StyleKey.flexDirection, FLEX_COL],
      [StyleKey.alignItems, ALIGN_CENTER],
      [StyleKey.width, catW],
      [StyleKey.gap, 6],
    ],
    {
      children: [
        mkNode(
          Tag.View,
          [
            [StyleKey.display, DISPLAY_FLEX],
            [StyleKey.alignItems, ALIGN_CENTER],
            [StyleKey.justifyContent, JUSTIFY_CENTER],
            [StyleKey.width, catW],
            [StyleKey.height, 68],
            [StyleKey.backgroundColor, 0xfff4f4f5],
            ...mkRad(12),
          ],
          {
            children: [
              mkNode(
                Tag.Svg,
                [
                  [StyleKey.width, 34],
                  [StyleKey.height, 34],
                ],
                { customPayload: CAT_SVGS[cat.art] },
              ),
            ],
          },
        ),
        mkNode(
          Tag.Text,
          [
            [StyleKey.fontSize, 12],
            [StyleKey.fontWeight, 500],
            [StyleKey.color, 0xff18181b],
            [StyleKey.textAlign, TEXT_CENTER],
            [StyleKey.width, catW],
            [StyleKey.height, 16],
          ],
          { text: cat.label },
        ),
      ],
    },
  ),
);

const gridRowNodes = [];
for (let ri = 0; ri < POPULAR.length; ri += 2) {
  const pair = [POPULAR[ri], POPULAR[ri + 1]].filter(Boolean);
  gridRowNodes.push(
    mkNode(
      Tag.View,
      [
        [StyleKey.display, DISPLAY_FLEX],
        [StyleKey.flexDirection, FLEX_ROW],
        [StyleKey.width, contentW],
        [StyleKey.gap, cardGap],
      ],
      {
        children: pair.map((p) =>
          mkNode(
            Tag.View,
            [
              [StyleKey.display, DISPLAY_FLEX],
              [StyleKey.flexDirection, FLEX_COL],
              [StyleKey.width, cardW],
              [StyleKey.gap, 4],
            ],
            {
              children: [
                mkNode(
                  Tag.Image,
                  [
                    [StyleKey.width, cardW],
                    [StyleKey.height, cardImgH],
                    [StyleKey.backgroundColor, 0xfff4f4f5],
                    ...mkRad(12),
                  ],
                  { imageSrc: PHOTOS[p.art] },
                ),
                mkNode(
                  Tag.Text,
                  [
                    [StyleKey.fontSize, 14],
                    [StyleKey.fontWeight, 600],
                    [StyleKey.color, 0xff111111],
                    [StyleKey.width, cardW],
                    [StyleKey.height, 19],
                    [StyleKey.marginTop, 4],
                  ],
                  { text: p.name },
                ),
                mkNode(
                  Tag.Text,
                  [
                    [StyleKey.fontSize, 12],
                    [StyleKey.fontWeight, 400],
                    [StyleKey.color, 0xff71717a],
                    [StyleKey.width, cardW],
                    [StyleKey.height, 16],
                  ],
                  { text: p.maker },
                ),
                mkNode(
                  Tag.Text,
                  [
                    [StyleKey.fontSize, 14],
                    [StyleKey.fontWeight, 700],
                    [StyleKey.color, 0xff111111],
                    [StyleKey.width, cardW],
                    [StyleKey.height, 19],
                    [StyleKey.marginTop, 2],
                  ],
                  { text: p.was ? `${p.price}  was ${p.was}` : p.price },
                ),
              ],
            },
          ),
        ),
      },
    ),
  );
}

const bakedTree = {
  children: [
    mkNode(
      Tag.View,
      [
        [StyleKey.display, DISPLAY_FLEX],
        [StyleKey.flexDirection, FLEX_COL],
        [StyleKey.width, width],
        [StyleKey.height, height],
        [StyleKey.backgroundColor, 0xffffffff],
      ],
      {
        children: [
          mkNode(
            Tag.View,
            [
              [StyleKey.display, DISPLAY_FLEX],
              [StyleKey.flexDirection, FLEX_COL],
              [StyleKey.width, width],
              [StyleKey.height, hdrH],
              [StyleKey.backgroundColor, 0xffffffff],
              [StyleKey.paddingTop, 14],
              [StyleKey.paddingLeft, sidePad],
              [StyleKey.paddingRight, sidePad],
            ],
            {
              children: [
                mkNode(
                  Tag.View,
                  [
                    [StyleKey.display, DISPLAY_FLEX],
                    [StyleKey.flexDirection, FLEX_ROW],
                    [StyleKey.alignItems, ALIGN_CENTER],
                    [StyleKey.justifyContent, JUSTIFY_BETWEEN],
                    [StyleKey.width, contentW],
                    [StyleKey.height, 36],
                  ],
                  {
                    children: [
                      mkNode(
                        Tag.Text,
                        [
                          [StyleKey.fontSize, 24],
                          [StyleKey.fontWeight, 700],
                          [StyleKey.color, 0xff111111],
                          [StyleKey.width, 160],
                          [StyleKey.height, 32],
                        ],
                        { text: 'Norrow' },
                      ),
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_ROW],
                          [StyleKey.alignItems, ALIGN_CENTER],
                          [StyleKey.gap, 10],
                        ],
                        {
                          children: [
                            mkNode(
                              Tag.View,
                              [
                                [StyleKey.display, DISPLAY_FLEX],
                                [StyleKey.alignItems, ALIGN_CENTER],
                                [StyleKey.justifyContent, JUSTIFY_CENTER],
                                [StyleKey.width, 34],
                                [StyleKey.height, 34],
                                [StyleKey.backgroundColor, 0xfff4f4f5],
                                ...mkRad(17),
                              ],
                              {
                                children: [
                                  mkNode(
                                    Tag.Svg,
                                    [
                                      [StyleKey.width, 18],
                                      [StyleKey.height, 18],
                                    ],
                                    { customPayload: SVG_REFRESH },
                                  ),
                                ],
                              },
                            ),
                            mkNode(
                              Tag.View,
                              [
                                [StyleKey.display, DISPLAY_FLEX],
                                [StyleKey.alignItems, ALIGN_CENTER],
                                [StyleKey.justifyContent, JUSTIFY_CENTER],
                                [StyleKey.width, 34],
                                [StyleKey.height, 34],
                                [StyleKey.backgroundColor, 0xfff4f4f5],
                                ...mkRad(17),
                              ],
                              {
                                children: [
                                  mkNode(
                                    Tag.Svg,
                                    [
                                      [StyleKey.width, 18],
                                      [StyleKey.height, 18],
                                    ],
                                    { customPayload: SVG_BAG },
                                  ),
                                ],
                              },
                            ),
                          ],
                        },
                      ),
                    ],
                  },
                ),
                mkNode(
                  Tag.View,
                  [
                    [StyleKey.display, DISPLAY_FLEX],
                    [StyleKey.flexDirection, FLEX_ROW],
                    [StyleKey.width, contentW],
                    [StyleKey.height, 42],
                    [StyleKey.marginTop, 6],
                  ],
                  {
                    children: ['Shop', 'Browse', 'Orders'].map((lbl, idx) =>
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_COL],
                          [StyleKey.alignItems, ALIGN_CENTER],
                          [StyleKey.justifyContent, JUSTIFY_BETWEEN],
                          [StyleKey.width, tabW],
                          [StyleKey.height, 42],
                          [StyleKey.paddingTop, 10],
                        ],
                        {
                          handlers: 1,
                          children: [
                            mkNode(
                              Tag.Text,
                              [
                                [StyleKey.fontSize, 14],
                                [StyleKey.fontWeight, idx === 0 ? 600 : 500],
                                [StyleKey.color, idx === 0 ? 0xff111111 : 0xff71717a],
                                [StyleKey.textAlign, TEXT_CENTER],
                                [StyleKey.width, tabW],
                                [StyleKey.height, 20],
                              ],
                              { text: lbl },
                            ),
                            mkNode(Tag.View, [
                              [StyleKey.width, tabW],
                              [StyleKey.height, 2],
                              [StyleKey.backgroundColor, idx === 0 ? 0xff111111 : 0xffe4e4e7],
                            ]),
                          ],
                        },
                      ),
                    ),
                  },
                ),
              ],
            },
          ),
          mkNode(
            Tag.ScrollView,
            [
              [StyleKey.display, DISPLAY_FLEX],
              [StyleKey.flexDirection, FLEX_COL],
              [StyleKey.width, width],
              [StyleKey.height, scrollH],
              [StyleKey.overflow, OVERFLOW_SCROLL],
              [StyleKey.backgroundColor, 0xffffffff],
            ],
            {
              children: [
                mkNode(
                  Tag.View,
                  [
                    [StyleKey.display, DISPLAY_FLEX],
                    [StyleKey.flexDirection, FLEX_COL],
                    [StyleKey.width, width],
                    [StyleKey.paddingTop, 14],
                    [StyleKey.paddingBottom, 36],
                    [StyleKey.paddingLeft, sidePad],
                    [StyleKey.paddingRight, sidePad],
                    [StyleKey.gap, 16],
                  ],
                  {
                    children: [
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_ROW],
                          [StyleKey.alignItems, ALIGN_CENTER],
                          [StyleKey.width, contentW],
                          [StyleKey.height, 42],
                          [StyleKey.paddingLeft, 14],
                          [StyleKey.paddingRight, 14],
                          [StyleKey.gap, 10],
                          [StyleKey.backgroundColor, 0xfff4f4f5],
                          ...mkRad(12),
                        ],
                        {
                          children: [
                            mkNode(
                              Tag.Svg,
                              [
                                [StyleKey.width, 16],
                                [StyleKey.height, 16],
                              ],
                              { customPayload: SVG_SEARCH },
                            ),
                            mkNode(
                              Tag.Text,
                              [
                                [StyleKey.fontSize, 14],
                                [StyleKey.fontWeight, 400],
                                [StyleKey.color, 0xff71717a],
                                [StyleKey.width, contentW - 60],
                                [StyleKey.height, 20],
                              ],
                              { text: 'Search 3,000 products' },
                            ),
                          ],
                        },
                      ),
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_ROW],
                          [StyleKey.alignItems, ALIGN_CENTER],
                          [StyleKey.justifyContent, JUSTIFY_BETWEEN],
                          [StyleKey.width, contentW],
                          [StyleKey.height, 156],
                          [StyleKey.paddingTop, 14],
                          [StyleKey.paddingBottom, 14],
                          [StyleKey.paddingLeft, 18],
                          [StyleKey.paddingRight, 14],
                          [StyleKey.backgroundColor, 0xff111111],
                          ...mkRad(16),
                        ],
                        {
                          children: [
                            mkNode(
                              Tag.View,
                              [
                                [StyleKey.display, DISPLAY_FLEX],
                                [StyleKey.flexDirection, FLEX_COL],
                                [StyleKey.width, contentW - 148],
                                [StyleKey.gap, 6],
                              ],
                              {
                                children: [
                                  mkNode(
                                    Tag.Text,
                                    [
                                      [StyleKey.fontSize, 10],
                                      [StyleKey.fontWeight, 600],
                                      [StyleKey.color, 0xffa1a1aa],
                                      [StyleKey.width, contentW - 148],
                                      [StyleKey.height, 14],
                                    ],
                                    { text: 'THE WINTER EDIT' },
                                  ),
                                  mkNode(
                                    Tag.Text,
                                    [
                                      [StyleKey.fontSize, 19],
                                      [StyleKey.fontWeight, 700],
                                      [StyleKey.color, 0xffffffff],
                                      [StyleKey.width, contentW - 148],
                                      [StyleKey.height, 48],
                                    ],
                                    { text: 'Warm layers, made to last.' },
                                  ),
                                  mkNode(
                                    Tag.View,
                                    [
                                      [StyleKey.display, DISPLAY_FLEX],
                                      [StyleKey.alignItems, ALIGN_CENTER],
                                      [StyleKey.justifyContent, JUSTIFY_CENTER],
                                      [StyleKey.width, 114],
                                      [StyleKey.height, 32],
                                      [StyleKey.marginTop, 4],
                                      [StyleKey.backgroundColor, 0xffffffff],
                                      ...mkRad(16),
                                    ],
                                    {
                                      children: [
                                        mkNode(
                                          Tag.Text,
                                          [
                                            [StyleKey.fontSize, 12],
                                            [StyleKey.fontWeight, 600],
                                            [StyleKey.color, 0xff111111],
                                            [StyleKey.textAlign, TEXT_CENTER],
                                            [StyleKey.width, 114],
                                            [StyleKey.height, 16],
                                          ],
                                          { text: 'Shop the edit' },
                                        ),
                                      ],
                                    },
                                  ),
                                ],
                              },
                            ),
                            mkNode(Tag.Image, [[StyleKey.width, 104], [StyleKey.height, 128], ...mkRad(10)], {
                              imageSrc: PHOTOS.hero,
                            }),
                          ],
                        },
                      ),
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_ROW],
                          [StyleKey.width, contentW],
                          [StyleKey.gap, catGap],
                        ],
                        { children: catNodes },
                      ),
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_ROW],
                          [StyleKey.alignItems, ALIGN_CENTER],
                          [StyleKey.justifyContent, JUSTIFY_BETWEEN],
                          [StyleKey.width, contentW],
                          [StyleKey.height, 38],
                        ],
                        {
                          children: [
                            mkNode(
                              Tag.View,
                              [
                                [StyleKey.display, DISPLAY_FLEX],
                                [StyleKey.flexDirection, FLEX_COL],
                                [StyleKey.width, contentW - 80],
                              ],
                              {
                                children: [
                                  mkNode(
                                    Tag.Text,
                                    [
                                      [StyleKey.fontSize, 17],
                                      [StyleKey.fontWeight, 700],
                                      [StyleKey.color, 0xff111111],
                                      [StyleKey.width, contentW - 80],
                                      [StyleKey.height, 22],
                                    ],
                                    { text: 'Popular this week' },
                                  ),
                                  mkNode(
                                    Tag.Text,
                                    [
                                      [StyleKey.fontSize, 12],
                                      [StyleKey.fontWeight, 400],
                                      [StyleKey.color, 0xff71717a],
                                      [StyleKey.width, contentW - 80],
                                      [StyleKey.height, 16],
                                    ],
                                    { text: 'Updated 5 min ago' },
                                  ),
                                ],
                              },
                            ),
                            mkNode(
                              Tag.Text,
                              [
                                [StyleKey.fontSize, 13],
                                [StyleKey.fontWeight, 600],
                                [StyleKey.color, 0xff111111],
                                [StyleKey.textAlign, TEXT_RIGHT],
                                [StyleKey.width, 64],
                                [StyleKey.height, 18],
                              ],
                              { text: 'See all' },
                            ),
                          ],
                        },
                      ),
                      ...gridRowNodes,
                      mkNode(
                        Tag.View,
                        [
                          [StyleKey.display, DISPLAY_FLEX],
                          [StyleKey.flexDirection, FLEX_ROW],
                          [StyleKey.alignItems, ALIGN_CENTER],
                          [StyleKey.width, contentW],
                          [StyleKey.height, 64],
                          [StyleKey.paddingLeft, 16],
                          [StyleKey.paddingRight, 16],
                          [StyleKey.gap, 14],
                          [StyleKey.backgroundColor, 0xfffafafa],
                          ...solidLine(0xffe4e4e7),
                          ...mkRad(14),
                        ],
                        {
                          children: [
                            mkNode(
                              Tag.Svg,
                              [
                                [StyleKey.width, 22],
                                [StyleKey.height, 22],
                              ],
                              { customPayload: SVG_TRUCK },
                            ),
                            mkNode(
                              Tag.View,
                              [
                                [StyleKey.display, DISPLAY_FLEX],
                                [StyleKey.flexDirection, FLEX_COL],
                                [StyleKey.width, contentW - 72],
                              ],
                              {
                                children: [
                                  mkNode(
                                    Tag.Text,
                                    [
                                      [StyleKey.fontSize, 14],
                                      [StyleKey.fontWeight, 600],
                                      [StyleKey.color, 0xff111111],
                                      [StyleKey.width, contentW - 72],
                                      [StyleKey.height, 19],
                                    ],
                                    { text: 'Free delivery over $50' },
                                  ),
                                  mkNode(
                                    Tag.Text,
                                    [
                                      [StyleKey.fontSize, 12],
                                      [StyleKey.fontWeight, 400],
                                      [StyleKey.color, 0xff71717a],
                                      [StyleKey.width, contentW - 72],
                                      [StyleKey.height, 16],
                                    ],
                                    { text: 'Returns are free within 30 days' },
                                  ),
                                ],
                              },
                            ),
                          ],
                        },
                      ),
                    ],
                  },
                ),
              ],
            },
          ),
        ],
      },
    ),
  ],
};

fs.mkdirSync(outDir, { recursive: true });
const jsPath = path.join(outDir, 'app.js');
fs.writeFileSync(jsPath, jsSource);

let bundleBytes = Buffer.from(jsSource, 'utf8');
let bundlePath = jsPath;
if (hermesc) {
  const hbcPath = path.join(outDir, 'app.hbc');
  execFileSync(hermesc, ['-emit-binary', '-O', '-out', hbcPath, jsPath], { stdio: 'inherit' });
  bundleBytes = fs.readFileSync(hbcPath);
  bundlePath = hbcPath;
}

const hbcIdentity = computeHbcIdentity(bundleBytes);
const bakedBytes = encodeBaked(bakedTree, {
  hbcIdentity,
  refWidth: width,
  refHeight: height,
});
const bakedPath = path.join(outDir, 'frame.baked');
fs.writeFileSync(bakedPath, bakedBytes);

if (webOut) {
  fs.mkdirSync(webOut, { recursive: true });
  const webHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Norrow</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: #ffffff; color: #111111; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif; -webkit-font-smoothing: antialiased; overflow: hidden; }
  .page { display: flex; flex-direction: column; height: 100vh; width: 100vw; background: #ffffff; }
  .hdr { padding: 14px ${sidePad}px 0; border-bottom: 1px solid #e4e4e7; background: #ffffff; flex-shrink: 0; }
  .brand-row { display: flex; align-items: center; justify-content: space-between; width: ${contentW}px; margin: 0 auto; height: 36px; }
  .brand { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; color: #111111; }
  .icons { display: flex; gap: 10px; }
  .icon-btn { width: 34px; height: 34px; border-radius: 17px; background: #f4f4f5; display: flex; align-items: center; justify-content: center; }
  .tabs { display: flex; width: ${contentW}px; margin: 6px auto 0; height: 42px; }
  .tab { flex: 1; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 500; color: #71717a; border-bottom: 2px solid transparent; cursor: pointer; }
  .tab.active { font-weight: 600; color: #111111; border-bottom-color: #111111; }
  .scroll { flex: 1; overflow-y: auto; scrollbar-width: none; }
  .scroll::-webkit-scrollbar { display: none; }
  .inner { width: ${contentW}px; margin: 0 auto; padding: 14px 0 36px; display: flex; flex-direction: column; gap: 16px; }
  .search { display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 14px; background: #f4f4f5; border-radius: 12px; color: #71717a; font-size: 14px; }
  .banner { display: flex; align-items: center; justify-content: space-between; height: 156px; padding: 14px 14px 14px 18px; background: #111111; border-radius: 16px; color: #ffffff; }
  .banner-left { display: flex; flex-direction: column; gap: 6px; max-width: ${contentW - 148}px; }
  .eyebrow { font-size: 10px; font-weight: 600; letter-spacing: 0.08em; color: #a1a1aa; }
  .hero-title { font-size: 19px; font-weight: 700; line-height: 1.22; }
  .cta { margin-top: 4px; width: 114px; height: 32px; border-radius: 16px; background: #ffffff; color: #111111; font-size: 12px; font-weight: 600; display: flex; align-items: center; justify-content: center; }
  .hero-img { width: 104px; height: 128px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
  .cats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
  .cat { display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .cat-tile { width: 100%; height: 68px; border-radius: 12px; background: #f4f4f5; display: flex; align-items: center; justify-content: center; }
  .cat-lbl { font-size: 12px; font-weight: 500; color: #18181b; }
  .sec-head { display: flex; align-items: center; justify-content: space-between; }
  .sec-title { font-size: 17px; font-weight: 700; color: #111111; }
  .sec-sub { font-size: 12px; color: #71717a; margin-top: 2px; }
  .see-all { font-size: 13px; font-weight: 600; color: #111111; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px ${cardGap}px; }
  .card { display: flex; flex-direction: column; gap: 4px; }
  .card img { width: 100%; height: ${cardImgH}px; border-radius: 12px; object-fit: cover; background: #f4f4f5; }
  .p-name { font-size: 14px; font-weight: 600; color: #111111; margin-top: 4px; }
  .p-maker { font-size: 12px; color: #71717a; }
  .p-price { font-size: 14px; font-weight: 700; color: #111111; margin-top: 2px; }
  .perk { display: flex; align-items: center; gap: 14px; padding: 14px 16px; background: #fafafa; border: 1px solid #e4e4e7; border-radius: 14px; }
  .perk-t { font-size: 14px; font-weight: 600; color: #111111; }
  .perk-s { font-size: 12px; color: #71717a; margin-top: 2px; }
</style>
</head>
<body>
<div class="page">
  <div class="hdr">
    <div class="brand-row">
      <div class="brand">Norrow</div>
      <div class="icons">
        <div class="icon-btn">${SVG_REFRESH}</div>
        <div class="icon-btn">${SVG_BAG}</div>
      </div>
    </div>
    <div class="tabs">
      <div class="tab active">Shop</div>
      <div class="tab">Browse</div>
      <div class="tab">Orders</div>
    </div>
  </div>
  <div class="scroll">
    <div class="inner">
      <div class="search">${SVG_SEARCH}<span>Search 3,000 products</span></div>
      <div class="banner">
        <div class="banner-left">
          <div class="eyebrow">THE WINTER EDIT</div>
          <div class="hero-title">Warm layers, made to last.</div>
          <div class="cta">Shop the edit</div>
        </div>
        <img class="hero-img" src="${PHOTOS.hero}" alt="" />
      </div>
      <div class="cats">
        ${CATEGORIES.map((c) => `<div class="cat"><div class="cat-tile">${CAT_SVGS[c.art]}</div><div class="cat-lbl">${c.label}</div></div>`).join('')}
      </div>
      <div class="sec-head">
        <div>
          <div class="sec-title">Popular this week</div>
          <div class="sec-sub">Updated 5 min ago</div>
        </div>
        <div class="see-all">See all</div>
      </div>
      <div class="grid">
        ${POPULAR.map((p) => `<div class="card"><img src="${PHOTOS[p.art]}" alt="" /><div class="p-name">${p.name}</div><div class="p-maker">${p.maker}</div><div class="p-price">${p.was ? `${p.price}  was ${p.was}` : p.price}</div></div>`).join('')}
      </div>
      <div class="perk">
        ${SVG_TRUCK}
        <div>
          <div class="perk-t">Free delivery over $50</div>
          <div class="perk-s">Returns are free within 30 days</div>
        </div>
      </div>
    </div>
  </div>
</div>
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
