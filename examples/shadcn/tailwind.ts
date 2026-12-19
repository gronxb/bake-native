#!/usr/bin/env node
// Compiles tailwind.css with Tailwind v4 and lowers the output into src/styles.css, the stylesheet
// `bake build` bundles for every target. src/styles.css is generated (and committed, because
// `pnpm check:targets` builds the app without running this script): edit tailwind.css or the
// components, then run `node tailwind.ts` (`--check` fails when src/styles.css is stale).
//
// Tailwind v4 writes CSS that native targets reject (`bake build` fails closed on it). The lowering
// has two kinds of steps:
//
// 1. Rewrites that give the same computed values Chrome computes:
//    - `@layer` blocks are unwrapped in the order the layers are declared (theme, base,
//      components, utilities), so the later layer still wins, and the statements are dropped;
//    - `@property --tw-*` rules become one `*, ::before, ::after { --tw-*: <initial-value> }` rule
//      (what Tailwind's own `@layer properties` fallback does for browsers without @property);
//    - shadcn's tokens (@octanejs/shadcn/theme.css) are oklch(): they become rgb(), and the
//      `.dark` block becomes `@media (prefers-color-scheme: dark) { :root { ... } }`;
//    - color-mix() of tokens (`bg-primary/20`, `ring-foreground/10`, ...) is computed per scheme
//      into a derived token (`--bake-mix-N`, a light and a dark value), and Tailwind's
//      `@supports (color: color-mix(...))` guard (true in Chrome) is unwrapped;
//    - `calc(infinity * 1px)` (rounded-full) becomes 9999px;
//    - escaped quotes in selectors become hex escapes, and @font-face rules move to the top (see
//      below: bake's CSS parser loses its place after a `\'`);
//
// 2. Every rule `bake-css-lint` (the check `bake build` runs) still rejects on iOS or Android is
//    wrapped in `@supports not (-bake-native: true)`: the web keeps it, native targets skip it.
//    Each one is listed in tools/css-report.json with its rule ids. A wrapped rule that matches an
//    element of the screen makes the web differ from native; tools/compare.ts checks that list
//    against the rendered page in Chromium.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import * as bakeCore from '../../packages/cli/dist/internal.js';
const { nativeTool } = bakeCore as any;

const app = dirname(fileURLToPath(import.meta.url));
const repo = resolve(app, '../..');
const check = process.argv.includes('--check');
const OUT = join(app, 'src/styles.css');
const REPORT = join(app, 'tools/css-report.json');
const NATIVE = '(-bake-native: true)';
const LINT_TARGETS = ['ios', 'android', 'windows'];

// ---------------------------------------------------------------- colors

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, fromLinear(c))));
}
function rgbToOklab([r, g, b]) {
  [r, g, b] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const num = (s, pct = 1) => (s.endsWith('%') ? (parseFloat(s) / 100) * pct : parseFloat(s));

/** A color value -> { rgb: [0..1]x3, alpha } (oklch, oklab, rgb, #hex, transparent), or null. */
function parseColor(v) {
  v = v.trim();
  if (v === 'transparent') return { rgb: [0, 0, 0], alpha: 0, transparent: true };
  let m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return { rgb: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255), alpha: 1 };
  m = v.match(/^(oklch|oklab|rgba?)\(([^)]*)\)$/);
  if (!m) return null;
  const [main, a = '1'] = m[2].split('/').map((s) => s.trim());
  const p = main.split(/[\s,]+/);
  const alpha = num(a);
  if (m[1] === 'oklch') {
    const [L, C, H] = [num(p[0]), num(p[1], 0.4), parseFloat(p[2]) || 0];
    const h = (H * Math.PI) / 180;
    return { rgb: oklabToRgb([L, C * Math.cos(h), C * Math.sin(h)]), alpha };
  }
  if (m[1] === 'oklab') return { rgb: oklabToRgb([num(p[0]), num(p[1], 0.4), num(p[2], 0.4)]), alpha };
  return { rgb: p.slice(0, 3).map((x) => num(x, 255) / 255), alpha: m[1] === 'rgba' && p[3] ? num(p[3]) : alpha };
}
function formatColor({ rgb, alpha }) {
  const [r, g, b] = rgb.map((c) => Math.round(c * 255));
  const a = Math.round(alpha * 1000) / 1000;
  return a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`;
}
const oklch = (rgb) => {
  const [L, a, b] = rgbToOklab(rgb);
  return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
};

/** color-mix(in oklab|oklch, A [p], B [q]) with premultiplied alpha, as CSS Color 5 defines it. */
function mix(space, A, pa, B, pb) {
  if (pa == null && pb == null) pa = pb = 0.5;
  else if (pa == null) pa = 1 - pb;
  else if (pb == null) pb = 1 - pa;
  const sum = pa + pb;
  const scale = sum < 1 ? sum : 1;
  pa /= sum;
  pb /= sum;
  // transparent has no hue or chroma of its own (missing components take the other color's).
  if (A.transparent && B.transparent) return { rgb: [0, 0, 0], alpha: 0 };
  if (B.transparent) return { rgb: A.rgb, alpha: A.alpha * pa * scale };
  if (A.transparent) return { rgb: B.rgb, alpha: B.alpha * pb * scale };
  const alpha = A.alpha * pa + B.alpha * pb;
  let lab;
  if (space === 'oklab') {
    const a = rgbToOklab(A.rgb),
      b = rgbToOklab(B.rgb);
    lab = a.map((x, i) => (alpha ? (x * A.alpha * pa + b[i] * B.alpha * pb) / alpha : 0));
  } else {
    const a = oklch(A.rgb),
      b = oklch(B.rgb);
    // achromatic colors have a powerless hue
    if (a[1] < 1e-4) a[2] = b[2];
    if (b[1] < 1e-4) b[2] = a[2];
    let dh = b[2] - a[2];
    if (dh > 180) a[2] += 360;
    else if (dh < -180) b[2] += 360;
    const [L, C] = [0, 1].map((i) => (alpha ? (a[i] * A.alpha * pa + b[i] * B.alpha * pb) / alpha : 0));
    const H = ((a[2] * pa + b[2] * pb) * Math.PI) / 180;
    lab = [L, C * Math.cos(H), C * Math.sin(H)];
  }
  return { rgb: oklabToRgb(lab), alpha: alpha * scale };
}

/** Splits a function's arguments at top-level commas. */
function splitArgs(s) {
  const out = [];
  let depth = 0,
    cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}
/** Index after the `)` that closes the `(` at `open`. */
function closing(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

// ---------------------------------------------------------------- tokens

function readTokens() {
  const theme = readFileSync(
    join(realpathSync(join(app, 'node_modules/@octanejs/shadcn')), 'src/styles/theme.css'),
    'utf8',
  );
  const blocks: Record<string, any> = {};
  for (const r of postcss.parse(theme).nodes) {
    if (r.type !== 'rule') continue;
    const key = r.selector === ':root' ? 'light' : r.selector === '.dark' ? 'dark' : null;
    if (!key) continue;
    blocks[key] = {};
    r.walkDecls((d) => {
      blocks[key][d.prop] = d.value;
    });
  }
  blocks.dark = { ...blocks.light, ...blocks.dark };
  return blocks;
}

// ---------------------------------------------------------------- lowering

function lower(css, tokens) {
  const root = postcss.parse(css);
  const notes = { mixes: 0, properties: 0 };

  // @property -> initial values
  const initial = [];
  root.walkAtRules('property', (a) => {
    let value = null;
    a.walkDecls('initial-value', (d) => {
      value = d.value;
    });
    initial.push([a.params.trim(), value ?? 'initial']);
    a.remove();
  });
  notes.properties = initial.length;
  // Tailwind's fallback for browsers without @property (replaced by the rule below).
  root.walkAtRules('layer', (a) => {
    if (a.params.trim() === 'properties') a.remove();
  });
  // @layer: unwrap the blocks in the order the layers were declared (`@layer theme, base, ...;`,
  // then first appearance), where the first block was; drop the statements.
  const order = [];
  root.walkAtRules('layer', (a) => {
    for (const n of a.params.split(',').map((x) => x.trim())) if (!order.includes(n)) order.push(n);
  });
  const blocks = [];
  root.walkAtRules('layer', (a) => {
    if (a.nodes && a.parent === root) blocks.push(a);
  });
  if (blocks.length) {
    const anchor = postcss.comment({ text: 'layers' });
    blocks[0].before(anchor);
    for (const name of order)
      for (const b of blocks) if (b.params.trim() === name) anchor.before(b.nodes.map((n) => n.clone()));
    for (const b of blocks) b.remove();
    anchor.remove();
  }
  root.walkAtRules('layer', (a) => {
    if (a.nodes) a.replaceWith(a.nodes);
    else a.remove();
  });
  if (initial.length) {
    const rule = postcss.rule({ selector: '*, ::before, ::after' });
    for (const [p, v] of initial) if (v !== 'initial') rule.append({ prop: p, value: v });
    root.prepend(rule);
  }
  root.walkRules((r) => {
    if (r.selector === ':root, :host') r.selector = ':root';
  });

  // shadcn tokens: rgb(), light and dark
  const rgbTokens: Record<string, Record<string, string>> = {};
  for (const scheme of ['light', 'dark']) {
    rgbTokens[scheme] = {};
    for (const [k, v] of Object.entries<string>(tokens[scheme])) {
      const c = parseColor(v);
      rgbTokens[scheme][k] = c ? formatColor(c) : v;
    }
  }
  const lightRule = postcss.rule({ selector: ':root' });
  for (const [k, v] of Object.entries(rgbTokens.light)) lightRule.append({ prop: k, value: v });
  const darkRule = postcss.rule({ selector: ':root' });
  for (const [k, v] of Object.entries(rgbTokens.dark))
    if (v !== rgbTokens.light[k]) darkRule.append({ prop: k, value: v });
  const darkMedia = postcss.atRule({ name: 'media', params: '(prefers-color-scheme: dark)' });
  darkMedia.append(darkRule);

  // color-mix(): derived tokens per scheme
  const resolveVar = (expr, scheme) => {
    const m = expr.match(/^var\((--[\w-]+)\)$/);
    if (m) {
      const v = tokens[scheme][m[1]];
      return v == null ? null : resolveVar(v, scheme);
    }
    return expr;
  };
  const mixes = new Map();
  const lowerMix = (fn) => {
    const inner = fn.slice('color-mix('.length, -1);
    const [space, a, b] = splitArgs(inner);
    const sp = space.replace(/^in\s+/, '').trim();
    if (!['oklab', 'oklch', 'srgb'].includes(sp)) return null;
    const part = (s) => {
      const m = s.match(/^(.*?)(?:\s+([\d.]+%))?$/);
      return [m[1].trim(), m[2] ? parseFloat(m[2]) / 100 : null];
    };
    const [ca, pa] = part(a),
      [cb, pb] = part(b);
    const value: Record<string, string> = {};
    for (const scheme of ['light', 'dark']) {
      const A = parseColor(resolveVar(ca, scheme) ?? ''),
        B = parseColor(resolveVar(cb, scheme) ?? '');
      if (!A || !B) return null;
      value[scheme] = formatColor(mix(sp === 'srgb' ? 'oklab' : sp, A, pa, B, pb));
    }
    const key = `${value.light}|${value.dark}`;
    if (!mixes.has(key)) mixes.set(key, { name: `--bake-mix-${mixes.size + 1}`, ...value, from: fn });
    return `var(${mixes.get(key).name})`;
  };
  root.walkDecls((d) => {
    let v = d.value,
      i;
    while ((i = v.indexOf('color-mix(')) >= 0) {
      const end = closing(v, i + 'color-mix'.length);
      const out = lowerMix(v.slice(i, end));
      if (!out) return;
      v = v.slice(0, i) + out + v.slice(end);
      notes.mixes++;
    }
    d.value = v;
  });
  for (const m of mixes.values()) {
    lightRule.append({ prop: m.name, value: m.light });
    if (m.dark !== m.light) darkRule.append({ prop: m.name, value: m.dark });
  }
  // Tailwind's color-mix guard is true in Chrome; the declarations in it are lowered now.
  root.walkAtRules('supports', (a) => {
    if (/color-mix/.test(a.params)) a.replaceWith(a.nodes);
  });
  // oklch()/oklab() literals left in utilities (none in shadcn's classes today)
  root.walkDecls((d) => {
    d.value = d.value.replace(/okl(?:ch|ab)\([^)]*\)/g, (c) => formatColor(parseColor(c)));
  });

  // rounded-full: calc(infinity * 1px) is clamped by Chrome to the largest length; any radius
  // over half the box draws the same pill.
  root.walkDecls((d) => {
    d.value = d.value.replaceAll('calc(infinity * 1px)', '9999px');
  });

  // Escaped quotes in selectors (Tailwind's `[&_svg:not([class*='size-'])]` class is
  // `.\[\&_svg\:not\(\[class\*\=\'size-\'\]\)\]`) become hex escapes, which mean the same:
  // bake's CSS parser reads `\'` as the start of a string and loses every rule after it, silently
  // (also inside @supports not (-bake-native: true), where the build check does not look).
  root.walkRules((r) => {
    r.selector = r.selector.replace(/\\'/g, '\\27 ').replace(/\\"/g, '\\22 ');
  });

  // @font-face first: bake build finds the faces to bundle with `bake-css-lint --font-faces`, which
  // stops at the same escaped quotes; with them rewritten this is only a precaution.
  const faces = [];
  root.walkAtRules('font-face', (a) => {
    faces.push(a);
    a.remove();
  });
  root.prepend(faces);

  // tokens first (after the @property initial values)
  const first = (root.first as any)?.selector === '*, ::before, ::after' ? root.first : null;
  if (first) {
    first.after(darkMedia);
    first.after(lightRule);
  } else root.prepend(lightRule, darkMedia);
  // keep the dark media after the light :root
  darkMedia.remove();
  lightRule.after(darkMedia);
  return { root, notes, mixes: [...mixes.values()] };
}

// ---------------------------------------------------------------- the bake lint

// The lint `bake build` runs, resolved the way `bake build` resolves it (BAKE_CSS_LINT, the toolchain
// package, or a cargo build in this checkout).
const cssLint = () => nativeTool('bake-css-lint');
function lint(css, target) {
  const out = execFileSync(cssLint(), [], {
    input: JSON.stringify({ sources: [{ file: 'styles.css', line: 1, css }], target }),
    maxBuffer: 64 << 20,
  });
  return JSON.parse(out as any);
}

/** The innermost rule (or at-rule) whose source range holds `line`. */
function nodeAt(root, line) {
  let found = null;
  root.walk((n) => {
    if ((n.type === 'rule' || n.type === 'atrule') && n.source.start.line <= line && line <= n.source.end.line)
      found = n;
  });
  return found;
}
const insideWebOnly = (n) => {
  for (let p = n.parent; p; p = p.parent)
    if (p.type === 'atrule' && p.name === 'supports' && p.params.includes('not') && p.params.includes('-bake-native'))
      return true;
  return false;
};

function wrapUnsupported(root) {
  const webOnly = new Map();
  for (let pass = 0; pass < 8; pass++) {
    const text = root.toString();
    const reparsed = postcss.parse(text);
    const errors = LINT_TARGETS.flatMap((t) => lint(text, t).map((e) => ({ ...e, target: t })));
    if (!errors.length) return { root: reparsed, webOnly: [...webOnly.values()] };
    const marks = new Map();
    for (const e of errors) {
      let n = nodeAt(reparsed, e.line);
      if (!n) throw new Error(`bake-css-lint: ${e.message} (line ${e.line}, no rule to wrap)`);
      if (n.type === 'atrule' && n.name === 'font-face') throw new Error(`@font-face: ${e.message}`);
      if (n.type === 'rule' && n.selector === ':root') throw new Error(`a token is not supported: ${e.message}`);
      if (insideWebOnly(n)) throw new Error(`still rejected inside @supports not ${NATIVE}: ${e.message}`);
      if (!marks.has(n)) marks.set(n, new Set());
      marks.get(n).add(`${e.id}${e.target === 'ios' ? '' : `@${e.target}`}`);
    }
    for (const [n, ids] of marks) {
      const key = n.type === 'rule' ? n.selector : `@${n.name} ${n.params}`;
      const media = [];
      for (let p = n.parent; p && p.type === 'atrule'; p = p.parent) media.unshift(`@${p.name} ${p.params}`);
      const prev = webOnly.get(key);
      webOnly.set(key, {
        selector: n.type === 'rule' ? n.selector : null,
        at: media,
        rule: key,
        ids: [...new Set([...(prev?.ids ?? []), ...ids])].sort(),
      });
      const wrap = postcss.atRule({ name: 'supports', params: `not ${NATIVE}` });
      n.replaceWith(wrap);
      wrap.append(n);
    }
    root = reparsed;
  }
  throw new Error('bake-css-lint still reports errors after 8 passes');
}

// ---------------------------------------------------------------- main

// The CLI's own script through this node (no .bin shim: it is a .cmd on Windows).
const cliPkg = join(app, 'node_modules/@tailwindcss/cli');
const cli = join(cliPkg, JSON.parse(readFileSync(join(cliPkg, 'package.json'), 'utf8')).bin.tailwindcss);
const raw = execFileSync(process.execPath, [cli, '-i', join(app, 'tailwind.css'), '-o', '-'], {
  cwd: app,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 << 20,
});
const { root: lowered, notes, mixes } = lower(raw, readTokens());
// The primitive trees have no generated content. Keep token defaults on the elements.
lowered.walkRules((rule) => {
  if (rule.selector === '*, ::before, ::after') rule.selector = '*';
});
const { root, webOnly } = wrapUnsupported(lowered);
const header =
  '/* Generated by tailwind.ts from tailwind.css (Tailwind v4 + @octanejs/shadcn/theme.css). Do not edit. */\n';
const css =
  header +
  root
    .toString()
    .replace(/\/\*! tailwindcss[^*]*\*\/\n?/, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\{[^{}]*\}/g, (body) => body.replace(/\n\s*/g, ' '))
    .trim() +
  '\n';
const report = { notes: { ...notes, derivedTokens: mixes.length }, webOnly };
const reportText =
  JSON.stringify(report, null, 2).replace(/\{[^{}]*\}/g, (entry) => entry.replace(/\n\s*/g, ' ')) + '\n';
if (check) {
  // A checkout with CRLF line endings (git autocrlf on Windows) holds the same files.
  const same = (f, t) => existsSync(f) && readFileSync(f, 'utf8').replaceAll('\r\n', '\n') === t;
  const stale = [
    [OUT, css],
    [REPORT, reportText],
  ].filter(([f, t]) => !same(f, t));
  if (stale.length) {
    console.error(`stale: ${stale.map(([f]) => f).join(', ')} (run node tailwind.ts)`);
    process.exit(1);
  }
  console.log('src/styles.css is up to date');
} else {
  writeFileSync(OUT, css);
  writeFileSync(REPORT, reportText);
  console.log(
    `src/styles.css: ${css.length} bytes, ${mixes.length} derived color tokens, ${notes.properties} @property initial values, ${webOnly.length} web-only rules (tools/css-report.json)`,
  );
}
