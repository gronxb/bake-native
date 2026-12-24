#!/usr/bin/env node
// A11y parity: the same Octane screen must give the same role / name tree on the web
// and on native. Reference: Chromium's accessibility tree (CDP `Accessibility.getFullAXTree`
// through Playwright, the tree screen readers and agent-device read) of the variant's dist/web;
// native: the Rust core's semantic tree (`inspect {"query":"a11y"}`) as the Windows parity5 test
// host has it after hydration, plus the `AxNode` records that host applied (it must hold the
// core's tree exactly). iOS, macOS and Android are compared through the core here; their
// platform trees are checked against the core by a11y-hosts.ts.
//
//   node tests/e2e/parity5/a11y.ts [--only app-starter,norrow] [--core-only] [--selftest]
//
// Both trees become the same list: one line per node with a compared role (landmarks, widgets,
// headings, lists, images, paragraphs ...; generic boxes, static text and inline formatting
// roles are left out, their children move up), `depth role "name" [states]`. States: heading
// level, checked, pressed, expanded, selected, disabled. The lists must be equal; the report
// shows a line diff per variant. Artifacts: tests/e2e/.e2e/parity5/a11y/<variant>/{web,core,
// host}.json, diff.txt; summary.md.
//
// Needs the variants built for web and windows (node parity5/build.ts --targets web,windows)
// and an interactive desktop (the host opens its window). --core-only skips the host and reads
// the last core dumps, whatever they were built from.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { serve } from '../../parity/lib/serve.ts';
import { requireSameSources } from './inputs.ts';
import { VARIANTS, out, repo } from './variants.ts';

const here = dirname(fileURLToPath(import.meta.url));
const artifacts = join(here, '../.e2e/parity5/a11y');

/** The screens compared: every examples/app demo and every norrow tab. */
export const A11Y_VARIANTS = [
  'app-a11y',
  'app-starter',
  'app-transit',
  'app-todo',
  'app-stats',
  'app-controls',
  'app-inline',
  'app-layout',
  'norrow-shop',
  'norrow-browse',
  'norrow-orders',
  'react-view-defaults',
  'rn-migration',
  'rn-parity-suite',
];

/** Roles both sides list (ARIA names). Everything else is flattened. */
export const COMPARED = new Set([
  'button',
  'link',
  'heading',
  'img',
  'textbox',
  'searchbox',
  'checkbox',
  'switch',
  'radio',
  'slider',
  'spinbutton',
  'combobox',
  'progressbar',
  'meter',
  'list',
  'listitem',
  'dialog',
  'alertdialog',
  'group',
  'tab',
  'tablist',
  'tabpanel',
  'navigation',
  'main',
  'banner',
  'contentinfo',
  'region',
  'complementary',
  'form',
  'article',
  'search',
  'separator',
  'status',
  'alert',
  'log',
  'figure',
  'toolbar',
  'radiogroup',
  'note',
  'paragraph',
  'date',
  'time',
  'datetime',
  'color',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'listbox',
  'option',
  'grid',
  'gridcell',
  'table',
  'row',
  'cell',
  'columnheader',
  'tooltip',
]);

/** Differences the source makes on purpose (a web-only branch on import.meta.env.BAKE_TARGET):
 *  variant -> [{ op: '-' web only | '+' core only, role, why }]. Listed, not failed. */
export const EXPECTED = {
  'app-starter': [
    {
      op: '-',
      role: 'link',
      why: 'Starter.tsrx draws its cards as <a href> on the web only (href is a native build error)',
    },
  ],
};

/** Chromium's internal role names -> ARIA. */
const WEB_ROLE = {
  image: 'img',
  DisclosureTriangle: 'button',
  RootWebArea: 'document',
  Date: 'date',
  InputTime: 'time',
  DateTime: 'datetime',
  ColorWell: 'color',
};

/** Roles whose children are the control's own parts (a select's options, a date input's fields). */
const LEAF = new Set(['combobox', 'date', 'time', 'datetime', 'color']);

const STATE_KEYS = ['level', 'checked', 'pressed', 'expanded', 'selected', 'disabled', 'now'];

/** A slider's current number (`now=` on its line): Chromium's AX value, the core's range. */
const sliderNow = (v) => {
  const x = Number(v);
  return v === undefined || v === null || v === '' || !Number.isFinite(x) ? undefined : Math.round(x * 1000) / 1000;
};

const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** A nested `{role, name, states, children}` tree -> parity lines. */
export function lines(root) {
  const outLines = [];
  (function walk(n, depth) {
    const shown = COMPARED.has(n.role);
    if (shown) {
      const st = STATE_KEYS.filter((k) => n.states?.[k] !== undefined && n.states[k] !== false).map(
        (k) => `${k}=${n.states[k]}`,
      );
      outLines.push(`${'  '.repeat(depth)}${n.role} "${clean(n.name)}"${st.length ? ' [' + st.join(' ') + ']' : ''}`);
    }
    for (const c of n.children ?? []) walk(c, shown ? depth + 1 : depth);
  })(root, 0);
  return outLines;
}

/** The core's `inspect a11y` JSON root -> the common shape. */
export function coreTree(a11y) {
  const conv = (n) => {
    const states = { ...(n.states ?? {}) };
    if (n.level) states.level = n.level;
    if (n.role === 'slider') states.now = sliderNow(n.range?.now);
    return { role: n.role, name: n.name ?? '', states, children: (n.children ?? []).map(conv) };
  };
  return conv(a11y.root);
}

/** CDP `getFullAXTree` nodes -> the common shape (ignored nodes are skipped, their children
 *  move up; the options of a select are its value, not nodes). */
export function webTree(nodes) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = nodes.find((n) => !n.parentId) ?? nodes[0];
  const conv = (n) => {
    const raw = n.role?.value ?? 'generic';
    const role = WEB_ROLE[raw] ?? raw;
    const states = {};
    for (const p of n.properties ?? []) {
      const v = p.value?.value;
      if (p.name === 'level') {
        if (role === 'heading') states.level = v;
      } // Chromium also gives list items their nesting level
      else if (p.name === 'checked') states.checked = v === 'mixed' ? 'mixed' : v === 'true' || v === true;
      else if (p.name === 'pressed') states.pressed = v === 'mixed' ? 'mixed' : v === 'true' || v === true;
      else if (p.name === 'expanded' || p.name === 'selected' || p.name === 'disabled')
        states[p.name] = v === true || v === 'true';
    }
    if (role === 'slider') states.now = sliderNow(n.value?.value);
    const kids = [];
    if (!LEAF.has(role)) {
      for (const id of n.childIds ?? []) {
        const c = byId.get(id);
        if (!c) continue;
        if (c.ignored) kids.push(...conv(c).children);
        else kids.push(conv(c));
      }
    }
    return { role, name: n.name?.value ?? '', states, children: kids };
  };
  return conv(root);
}

/** Line diff (LCS): [{ op: ' ' | '-' | '+', line }]. `-` web only, `+` core only. */
export function diff(a, b) {
  const m = a.length,
    n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const outOps = [];
  let i = 0,
    j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      outOps.push({ op: ' ', line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) outOps.push({ op: '-', line: a[i++] });
    else outOps.push({ op: '+', line: b[j++] });
  }
  while (i < m) outOps.push({ op: '-', line: a[i++] });
  while (j < n) outOps.push({ op: '+', line: b[j++] });
  return outOps;
}

/** Role -> count, of the compared lines. */
const roleCounts = (ls) =>
  ls.reduce((m, l) => {
    const r = l.trim().split(' ')[0];
    m[r] = (m[r] ?? 0) + 1;
    return m;
  }, {});

/** The host's applied `AxNode` records hold the core's tree: same nodes, roles, names, children. */
export function hostMatchesCore(a11y, host) {
  const flat = new Map();
  (function walk(n, parent) {
    const id = n.id ?? 4294967295;
    flat.set(id, {
      role: n.role,
      name: n.name ?? '',
      testId: n.testId ?? '',
      children: (n.children ?? []).map((c) => c.id),
    });
    for (const c of n.children ?? []) walk(c, id);
  })(a11y.root);
  const problems = [];
  const hostById = new Map(host.map((h) => [h.id, h]));
  for (const [id, c] of flat) {
    const h = hostById.get(id);
    if (!h) {
      problems.push(`host has no node ${id} (${c.role} "${c.name}")`);
      continue;
    }
    if (
      h.role !== c.role ||
      h.name !== c.name ||
      h.testId !== c.testId ||
      JSON.stringify(h.children) !== JSON.stringify(c.children)
    ) {
      problems.push(
        `node ${id}: host ${h.role} "${h.name}" ${JSON.stringify(h.children)} vs core ${c.role} "${c.name}" ${JSON.stringify(c.children)}`,
      );
    }
  }
  for (const h of host)
    if (!flat.has(h.id)) problems.push(`host keeps node ${h.id} (${h.role} "${h.name}") the core no longer has`);
  return problems;
}

/** Web stand-ins for platform UI the native host draws itself (as parity5's cells hide them). */
const WEB_PLATFORM_CSS = {
  header: '#root > header[style*="z-index"] { display: none !important; }',
  tabBar: '#root > header[style*="z-index"], #root > nav[role="tablist"] { display: none !important; }',
};

async function webSnapshot(browser, variant, size) {
  const server = await serve(join(out, 'variants', variant, 'dist/web'));
  try {
    const context = await browser.newContext({
      viewport: { width: size[0], height: size[1] },
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(server.url + 'index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('root')?.children.length > 0, null, { timeout: 15000 });
    const css = WEB_PLATFORM_CSS[VARIANTS[variant]?.platformUI];
    if (css) await page.addStyleTag({ content: css });
    for (let i = 0; i < 4; i++)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Accessibility.enable');
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    await context.close();
    return { engine: `chromium ${browser.version()}`, nodes };
  } finally {
    await server.close();
  }
}

function coreSnapshot(variant, size) {
  const isMac = process.platform === 'darwin';
  const targetDir = process.env.CARGO_TARGET_DIR ? process.env.CARGO_TARGET_DIR : join(repo, 'native/rust/target');
  const host = isMac
    ? join(targetDir, 'release', 'bakenative-parity5')
    : join(out, 'windows-host', 'bakenative-parity5.exe');
  const bundleTarget = isMac ? 'mac' : 'windows';
  if (!existsSync(host)) {
    throw new Error(`${host} missing: node tests/e2e/parity5/build.ts --targets web,${bundleTarget}`);
  }
  const dist = join(out, 'variants', variant, 'dist');
  requireSameSources(join(dist, bundleTarget), join(dist, 'web'));
  const raw = join(artifacts, variant, 'raw');
  rmSync(raw, { recursive: true, force: true });
  mkdirSync(raw, { recursive: true });
  execFileSync(
    host,
    [
      '--bundle',
      join(out, 'variants', variant, `dist/${bundleTarget}`),
      '--size',
      size.join('x'),
      '--scheme',
      'light',
      '--out',
      raw,
      '--a11y-only',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], timeout: 90000, env: { ...process.env, BAKE_NO_DIALOGS: '1' } },
  );
  return JSON.parse(readFileSync(join(raw, 'a11y.json'), 'utf8'));
}

function selftest() {
  const web = webTree([
    { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2', '5', '6'] },
    { nodeId: '2', parentId: '1', role: { value: 'generic' }, ignored: true, childIds: ['3'] },
    {
      nodeId: '3',
      parentId: '2',
      role: { value: 'heading' },
      name: { value: 'Hi  there' },
      properties: [{ name: 'level', value: { value: 2 } }],
      childIds: ['4'],
    },
    { nodeId: '4', parentId: '3', role: { value: 'StaticText' }, name: { value: 'Hi there' } },
    {
      nodeId: '5',
      parentId: '1',
      role: { value: 'DisclosureTriangle' },
      name: { value: 'More' },
      properties: [{ name: 'expanded', value: { value: false } }],
    },
    {
      nodeId: '6',
      parentId: '1',
      role: { value: 'slider' },
      name: { value: 'Rating' },
      value: { type: 'string', value: '4' },
    },
  ]);
  const core = coreTree({
    root: {
      role: 'document',
      children: [
        { id: 3, role: 'heading', level: 2, name: 'Hi there', children: [{ id: 4, role: 'text', name: 'Hi there' }] },
        { id: 5, role: 'button', name: 'More', states: { expanded: false, focusable: true } },
        { id: 6, role: 'slider', name: 'Rating', value: '4', range: { min: 1, max: 5, now: 4 } },
      ],
    },
  });
  const a = lines(web),
    b = lines(core);
  const ok =
    JSON.stringify(a) === JSON.stringify(b) &&
    JSON.stringify(a) === JSON.stringify(['heading "Hi there" [level=2]', 'button "More"', 'slider "Rating" [now=4]']);
  const d = diff(['a', 'b', 'c'], ['a', 'c', 'd'])
    .map((x) => x.op + x.line)
    .join(',');
  const okDiff = d === ' a,-b, c,+d';
  const mut = lines(
    coreTree({ root: { role: 'document', children: [{ id: 3, role: 'heading', level: 3, name: 'Hi there' }] } }),
  );
  const midpoint = lines(
    coreTree({
      root: {
        role: 'document',
        children: [{ id: 6, role: 'slider', name: 'Rating', range: { min: 1, max: 5, now: 3 } }],
      },
    }),
  );
  const caught = JSON.stringify(mut) !== JSON.stringify(a) && !a.includes(midpoint[0]);
  console.log(
    `selftest: normalize ${ok ? 'ok' : 'FAIL ' + JSON.stringify([a, b])}, diff ${okDiff ? 'ok' : 'FAIL ' + d}, mutation ${caught ? 'caught' : 'MISSED'}`,
  );
  process.exit(ok && okDiff && caught ? 0 : 1);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--selftest')) return selftest();
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;
  const coreOnly = argv.includes('--core-only');
  const variants = A11Y_VARIANTS.filter((v) => !only || only.some((o) => v.includes(o)));
  const size = [390, 844];
  const browser = await chromium.launch();
  const rows = [];
  let failed = 0;
  try {
    for (const v of variants) {
      const dir = join(artifacts, v);
      mkdirSync(dir, { recursive: true });
      const web = await webSnapshot(browser, v, size);
      writeFileSync(join(dir, 'web.json'), JSON.stringify(web, null, 1));
      let native;
      if (coreOnly && existsSync(join(dir, 'raw/a11y.json')))
        native = JSON.parse(readFileSync(join(dir, 'raw/a11y.json'), 'utf8'));
      else native = coreSnapshot(v, size);
      writeFileSync(join(dir, 'core.json'), JSON.stringify(native.core, null, 1));
      const w = lines(webTree(web.nodes)),
        c = lines(coreTree(native.core));
      const d = diff(w, c);
      const expected = (x) => (EXPECTED[v] ?? []).some((e) => e.op === x.op && x.line.trim().startsWith(e.role + ' '));
      const allowed = d.filter((x) => x.op !== ' ' && expected(x)).length;
      const webOnly = d.filter((x) => x.op === '-' && !expected(x)).length,
        coreOnly2 = d.filter((x) => x.op === '+' && !expected(x)).length;
      const hostProblems = native.host ? hostMatchesCore(native.core, native.host) : ['no host dump'];
      writeFileSync(
        join(dir, 'diff.txt'),
        `# ${v}: web (-) vs core (+)\n` +
          d.map((x) => x.op + ' ' + x.line).join('\n') +
          '\n' +
          (hostProblems.length ? '\n# host vs core\n' + hostProblems.join('\n') + '\n' : ''),
      );
      const ok = webOnly === 0 && coreOnly2 === 0 && hostProblems.length === 0;
      if (!ok) failed++;
      rows.push({
        v,
        web: w.length,
        core: c.length,
        matched: d.filter((x) => x.op === ' ').length,
        webOnly,
        coreOnly: coreOnly2,
        allowed,
        host: hostProblems.length,
        ok,
        webRoles: roleCounts(w),
        coreRoles: roleCounts(c),
        sample: d
          .filter((x) => x.op !== ' ')
          .slice(0, 6)
          .map((x) => x.op + ' ' + x.line.trim()),
      });
      console.log(
        `${ok ? 'pass' : 'FAIL'}  ${v.padEnd(16)} web ${String(w.length).padStart(3)}  core ${String(c.length).padStart(3)}  matched ${String(rows.at(-1).matched).padStart(3)}  web-only ${webOnly}  core-only ${coreOnly2}${allowed ? '  expected ' + allowed : ''}  host ${hostProblems.length ? hostProblems.length + ' problem(s)' : 'ok'}`,
      );
      for (const s of rows.at(-1).sample) console.log('      ' + s);
    }
  } finally {
    await browser.close();
  }
  const roles = [...new Set(rows.flatMap((r) => [...Object.keys(r.webRoles), ...Object.keys(r.coreRoles)]))].sort();
  const sum = (k, r) => rows.reduce((a, x) => a + (x[k][r] ?? 0), 0);
  const md = [
    `# a11y parity: Chromium accessibility tree vs the Rust core's semantic tree`,
    '',
    '| variant | web | core | matched | web only | core only | expected (source branches) | host applied | verdict |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.v} | ${r.web} | ${r.core} | ${r.matched} | ${r.webOnly} | ${r.coreOnly} | ${r.allowed} | ${r.host ? r.host + ' problem(s)' : 'same as core'} | ${r.ok ? 'pass' : 'FAIL'} |`,
    ),
    '',
    '## Roles (compared lines, all variants)',
    '',
    '| role | web | core |',
    '| --- | --- | --- |',
    ...roles.map((r) => `| ${r} | ${sum('webRoles', r)} | ${sum('coreRoles', r)} |`),
  ];
  writeFileSync(join(artifacts, 'summary.md'), md.join('\n') + '\n');
  console.log(`\n${rows.length - failed}/${rows.length} variants equal. ${join(artifacts, 'summary.md')}`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
