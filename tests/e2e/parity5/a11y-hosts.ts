#!/usr/bin/env node
// a11y on the hosts: the platform accessibility tree each native host builds from the core's
// semantic tree must hold the core's roles, names and reading order (`bake inspect a11y`).
//
//   node tests/e2e/parity5/a11y-hosts.ts --platform mac [--only app-a11y,app-todo] [--no-build]
//   node tests/e2e/parity5/a11y-hosts.ts --platform ios --device <udid>       (agent-device)
//   node tests/e2e/parity5/a11y-hosts.ts --selftest
// Android runs on the e2e runner: tests/e2e/a11y/android.e2e.ts (uiautomator, with the mapping below).
//
// Per variant both sides become the same list of lines, `depth role "name"`, in reading order:
//
// - expected: the core tree (`inspect a11y`) projected through the host's documented mapping
//   (native/rust/schema/README.md, "Platform mapping"): which nodes are elements, containers or
//   transparent on that platform, and the platform role each ARIA role becomes.
// - actual: what the platform's own accessibility API reports: macOS the NSAccessibility tree of
//   the parity5 host (in process: what VoiceOver and Accessibility Inspector read), iOS the
//   XCUITest snapshot agent-device takes of the brownfield app (Android: a11y/android.e2e.ts,
//   `uiautomator dump`).
//
// The lists must be equal. Artifacts: tests/e2e/.e2e/parity5/a11y-hosts/<platform>/<variant>/
// {core.json, host.json, expected.txt, actual.txt, diff.txt}; summary.md next to them.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missingMessage, PARITY5_MAC } from '../support/missing-host.ts';
import { makeVariant, out, repo } from './variants.ts';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : d;
};
const flag = (n) => argv.includes(n);
const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** The screens compared: forms, lists, tabs, live regions, controls, an open `<dialog>` sheet. */
export const HOST_VARIANTS = [
  'app-a11y',
  'app-todo',
  'app-controls',
  'app-controls-sheet',
  'app-starter',
  'norrow-shop',
  'norrow-orders',
  'react-view-defaults',
];
/** Variants that do not build for a platform (norrow uses native.Share, which the iOS build
 *  rejects as an undeclared capability). */
export const SKIP = { ios: ['norrow-shop', 'norrow-orders'] };

// ---------------------------------------------------------------------------------------------
// The core tree -> what each platform should show (mirrors native/apple/Accessibility.swift
// `BakeAxTree.shape` / `label`, native/appkit|uikit/Accessibility.swift and the Android
// AccessibilityNodeProvider).

const CONTAINER = new Set([
  'document',
  'list',
  'dialog',
  'alertdialog',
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
  'toolbar',
  'radiogroup',
  'figure',
  'note',
  'listitem',
  'group',
  'menu',
  'listbox',
  'grid',
  'table',
  'row',
]);
const LANDMARK = new Set(['navigation', 'main', 'banner', 'contentinfo', 'region', 'complementary', 'form', 'search']);
/** Roles whose label is never their content (fields, ranges, images). */
const NO_CONTENT_NAME = new Set([
  'textbox',
  'searchbox',
  'combobox',
  'slider',
  'spinbutton',
  'progressbar',
  'meter',
  'img',
]);
/** Native form controls may be the platform's own control (role "control" in the dumps). */
const NATIVE = new Set([
  'textbox',
  'searchbox',
  'checkbox',
  'switch',
  'radio',
  'slider',
  'combobox',
  'progressbar',
  'meter',
  'date',
  'time',
  'datetime',
  'color',
  'spinbutton',
]);

const isClickable = (n) => !!n.states?.clickable;

/** 'transparent' | 'container' | 'leaf' on Apple (BakeAxTree.shape). */
export function appleShape(n) {
  if (CONTAINER.has(n.role)) return 'container';
  if (['generic', 'none', 'paragraph'].includes(n.role)) {
    if (isClickable(n)) return 'leaf';
    if (n.testId && (n.children ?? []).length && onlyText(n)) return 'leaf';
    return 'transparent';
  }
  if (n.role === 'separator') return 'transparent';
  // A cell holding elements (a day's button) is a container of them.
  if (['cell', 'gridcell', 'columnheader'].includes(n.role)) return onlyText(n) ? 'leaf' : 'container';
  if (['alert', 'status', 'log'].includes(n.role))
    return (n.children ?? []).every((c) => c.role === 'text') ? 'leaf' : 'container';
  return 'leaf';
}

/** The subtree is static text in plain boxes (BakeAxTree.onlyText). */
function onlyText(n) {
  return (n.children ?? []).every(
    (c) =>
      c.role === 'text' ||
      (['generic', 'none', 'paragraph'].includes(c.role) &&
        !isClickable(c) &&
        !c.testId &&
        !clean(c.name) &&
        onlyText(c)),
  );
}

function subtreeText(n) {
  if (n.role === 'text') return n.name ?? '';
  return (n.children ?? []).map(subtreeText).filter(Boolean).join(' ');
}

/** The label a platform shows (BakeAxTree.label). */
export function label(n, shape) {
  const name = clean(n.name);
  if (name) return name;
  if (NO_CONTENT_NAME.has(n.role)) return '';
  return shape === 'leaf' ? clean(subtreeText(n)) : '';
}

/** AppKit role (BakeNativeNSView.axRole) as the dump names it. */
function macRole(n, container) {
  const R = {
    button: 'AXButton',
    link: 'AXLink',
    heading: 'AXHeading',
    text: 'AXStaticText',
    img: 'AXImage',
    textbox: 'AXTextField',
    searchbox: 'AXTextField',
    checkbox: 'AXCheckBox',
    switch: 'AXCheckBox',
    radio: 'AXRadioButton',
    tab: 'AXRadioButton',
    slider: 'AXSlider',
    spinbutton: 'AXIncrementor',
    progressbar: 'AXProgressIndicator',
    meter: 'AXLevelIndicator',
    combobox: 'AXPopUpButton',
    date: 'AXDateField',
    time: 'AXDateField',
    datetime: 'AXDateField',
    color: 'AXColorWell',
    list: 'AXList',
    tablist: 'AXTabGroup',
    menu: 'AXMenu',
    menuitem: 'AXMenuItem',
    listbox: 'AXList',
    option: 'AXStaticText',
    menuitemcheckbox: 'AXMenuItem',
    menuitemradio: 'AXMenuItem',
    grid: 'AXTable',
    table: 'AXTable',
    row: 'AXRow',
    cell: 'AXCell',
    gridcell: 'AXCell',
    columnheader: 'AXCell',
  };
  // Chromium on macOS: any aria-haspopup (dialog too) is a pop-up button, unless aria-pressed.
  if (n.role === 'button' && n.hasPopup && n.states?.pressed === undefined) return 'AXPopUpButton';
  if (R[n.role]) return R[n.role];
  if (!container && isClickable(n)) return 'AXButton';
  return container ? 'AXGroup' : 'AXStaticText';
}

/** UIKit container type of a container node (BakeNativeUIView.axContainerType). */
export function iosContainerType(aria) {
  if (aria === 'grid' || aria === 'table') return 'dataTable';
  return aria === 'list' || aria === 'listbox' ? 'list' : LANDMARK.has(aria) ? 'landmark' : 'semanticGroup';
}

/** UIKit kind of a leaf (traits) / container as the comparator names it (XCUITest's snapshot
 *  has no container type: `iosContainerTypes` checks it on the in-process tree). */
function iosRole(n, container) {
  if (container) return 'container';
  switch (n.role) {
    case 'button':
    case 'checkbox':
    case 'switch':
    case 'combobox':
    case 'tab':
    case 'date':
    case 'time':
    case 'datetime':
    case 'color':
      return 'button';
    // No UIKit trait: the value spells the role ("radio button, checked", "menu item").
    case 'radio':
      return 'radio';
    case 'menuitem':
    case 'menuitemcheckbox':
    case 'menuitemradio':
      return 'menuitem';
    case 'option':
      return isClickable(n) ? 'button' : 'text';
    case 'cell':
    case 'gridcell':
    case 'columnheader':
    case 'tooltip':
      return isClickable(n) ? 'button' : 'text';
    case 'link':
      return 'link';
    case 'heading':
      return 'text'; // the header trait (XCUITest reports StaticText)
    case 'img':
      return 'image';
    case 'text':
    case 'paragraph':
    case 'alert':
    case 'status':
    case 'log':
    case 'note':
      return 'text';
    case 'textbox':
    case 'searchbox':
      return 'textField';
    case 'slider':
    case 'spinbutton':
      return 'adjustable';
    case 'progressbar':
    case 'meter':
      return 'progress';
    default:
      return isClickable(n) ? 'button' : 'text';
  }
}

/** Android class (AccessibilityNodeInfo.className, short) of a node (AxMapping.spec). */
function androidRole(n) {
  const R = {
    button: 'Button',
    link: 'Button',
    tab: 'Button',
    heading: 'TextView',
    text: 'TextView',
    paragraph: 'TextView',
    note: 'TextView',
    alert: 'TextView',
    status: 'TextView',
    log: 'TextView',
    img: 'ImageView',
    textbox: 'EditText',
    searchbox: 'EditText',
    checkbox: 'CheckBox',
    switch: 'Switch',
    radio: 'RadioButton',
    radiogroup: 'RadioGroup',
    slider: 'SeekBar',
    spinbutton: 'SeekBar',
    progressbar: 'ProgressBar',
    meter: 'ProgressBar',
    combobox: 'Spinner',
    list: 'ListView',
    tablist: 'TabWidget',
    separator: 'View',
    date: 'Button',
    time: 'Button',
    datetime: 'Button',
    color: 'Button',
    menu: 'ListView',
    menuitem: 'MenuItem',
    menuitemcheckbox: 'MenuItem',
    menuitemradio: 'MenuItem',
    listbox: 'ListView',
    option: 'CheckedTextView',
    grid: 'GridView',
    table: 'GridView',
    columnheader: 'TextView',
    tooltip: 'TextView',
  };
  if (['cell', 'gridcell'].includes(n.role)) return isClickable(n) ? 'Button' : 'TextView';
  if (R[n.role]) return R[n.role];
  if (['generic', 'none'].includes(n.role) && isClickable(n)) return 'Button';
  return 'ViewGroup';
}

/** Android: every semantic node is a virtual node of the view's AccessibilityNodeProvider (the
 *  core already flattened generic boxes), in tree order; its name is `text` for text roles and
 *  `content-desc` otherwise (both read the same here). Native controls are the platform views. */
export function androidExpected(root, visible) {
  const lines = [];
  (function walk(n, depth) {
    for (const c of n.children ?? []) {
      // uiautomator lists only nodes visible to the user (the provider's isVisibleToUser: on the
      // page and not clipped away); a native control's view is checked when it is there.
      if (visible && visible.get(c.id) === false) continue;
      const role = androidRole(c);
      const native = NATIVE.has(c.role);
      lines.push({
        depth,
        role,
        name: clean(c.name),
        native,
        aria: c.role,
        id: c.testId ?? '',
        optional: native && visible && !visible.has(c.id),
      });
      if (!NATIVE.has(c.role)) walk(c, depth + 1);
    }
  })(root, 0);
  return lines;
}

/** Expected lines for `platform` from the core's `inspect a11y` root. Open `<dialog>` sheets
 *  (modal dialogs) are presented in a sheet of their own, so their lines (the dialog element
 *  and its elements, from depth 0) follow the page's. */
export function expectedLines(root, platform, visible) {
  if (platform === 'android') return androidExpected(root, visible);
  const lines = [];
  const sheets = [];
  appleLines(lines, root, platform, sheets);
  for (const d of sheets) appleLines(lines, { children: [d] }, platform, null);
  return lines;
}

/** An open `<dialog>` presented as a sheet (the core marks it modal). */
export const isSheet = (n) => (n.role === 'dialog' || n.role === 'alertdialog') && !!n.states?.modal;

/** Apple lines of `root`'s children into `lines`; sheets are set aside into `sheets` (null:
 *  walked in place). */
function appleLines(lines, root, platform, sheets) {
  (function walk(n, depth) {
    for (const c of n.children ?? []) {
      if (sheets && isSheet(c)) {
        sheets.push(c);
        continue;
      }
      let shape = appleShape(c);
      // A box with a name or a test id is a group on both Apple platforms.
      if (shape === 'transparent' && (clean(c.name) || c.testId) && c.role !== 'separator') shape = 'container';
      if (shape === 'transparent') {
        walk(c, depth);
        continue;
      }
      // iOS: a grid's or table's rows are not elements (the data table holds the cells).
      if (platform === 'ios' && c.role === 'row' && (n.role === 'grid' || n.role === 'table')) {
        walk(c, depth);
        continue;
      }
      const container = shape === 'container';
      const role = platform === 'mac' ? macRole(c, container) : iosRole(c, container);
      lines.push({ depth, role, name: label(c, shape), native: NATIVE.has(c.role), aria: c.role, id: c.testId ?? '' });
      if (container) walk(c, depth + 1);
    }
  })(root, 0);
}

// ---------------------------------------------------------------------------------------------
// Platform dumps -> lines.

/** macOS: `BakeNativeNSView.accessibilityDump()` (nested {role, subrole, label, value, children}). */
export function macLines(host) {
  const lines = [];
  (function walk(items, depth) {
    for (const d of items ?? []) {
      const name = d.role === 'AXStaticText' ? clean(d.value) : clean(d.label ?? d.title ?? '');
      lines.push({ depth, role: d.role, name });
      if (d.children && d.role !== 'control') walk(d.children, depth + 1);
    }
  })(host, 0);
  return lines;
}

/** macOS through the AX API (ax-dump): the page's elements are the children of the window's
 *  scroll area (the host's scroll view; the page view itself is ignored by AX clients). SwiftUI
 *  hosting wrappers (AXHostingView groups) are not elements of their own: their control is. */
export function macAxLines(window) {
  const find = (n) => (n.role === 'AXScrollArea' ? n : (n.children ?? []).map(find).find(Boolean));
  const area = find(window);
  if (!area) throw new Error('ax-dump: no AXScrollArea in the window');
  const lines = [];
  // Then each open sheet (AXSheet: the SwiftUI sheet hosting a `<dialog>`; its page content is
  // the sheet's scroll area).
  const sheets = [];
  (function findSheets(n) {
    if (n.role === 'AXSheet') sheets.push(n);
    else (n.children ?? []).forEach(findSheets);
  })(window);
  const areas = [area, ...sheets.map(find).filter(Boolean)];
  const walk = (items, depth) => {
    for (const d of items ?? []) {
      if (d.role === 'AXScrollBar') continue;
      if (
        d.subrole === 'AXHostingView' ||
        (d.role === 'AXGroup' &&
          !d.label &&
          !d.title &&
          !d.subrole &&
          d.children?.length === 1 &&
          d.children[0].role !== 'AXGroup' &&
          d.hosting)
      ) {
        walk(d.children, depth);
        continue;
      }
      const name = d.role === 'AXStaticText' ? clean(d.value ?? d.label) : clean(d.label ?? d.title ?? '');
      lines.push({ depth, role: d.role, name, id: d.identifier ?? '' });
      if (CONTROL_ROLES.has(d.role)) continue;
      walk(d.children, depth + 1);
    }
  };
  for (const a of areas) walk(a.children, 0);
  return lines;
}
/** AX roles whose children are the control's own parts (not page elements). */
const CONTROL_ROLES = new Set([
  'AXDateTimeArea',
  'AXUnknown',
  'AXCheckBox',
  'AXSlider',
  'AXPopUpButton',
  'AXTextField',
  'AXTextArea',
  'AXRadioButton',
  'AXButton',
  'AXLink',
  'AXHeading',
  'AXIncrementor',
  'AXProgressIndicator',
  'AXLevelIndicator',
  'AXDateField',
  'AXColorWell',
  'AXImage',
  'AXStaticText',
]);

/** Lines equal when depth and name match and the role is the expected one (or, for a native
 *  control, the platform's own control role). */
function same(e, a, platform) {
  if (e.depth !== a.depth || clean(e.name) !== clean(a.name)) return false;
  // The test id (accessibilityIdentifier / AXIdentifier / resource-id) where the core has one.
  if (e.id && (a.id ?? '') !== e.id) return false;
  if (e.role === a.role) return true;
  if (!e.native) return false;
  return (NATIVE_ROLES[platform]?.[e.aria] ?? NATIVE_ROLES[platform]?.['*'] ?? []).includes(a.role);
}

/** What a native form control (the platform's own control, not an ARIA widget) reports instead
 *  of the mapped role, per ARIA role. macOS: SwiftUI's controls (a radio is a Toggle, so a
 *  checkbox; a meter is a Gauge, which SwiftUI reports as AXUnknown; date / time inputs are
 *  DatePickers, AXDateTimeArea). */
const NATIVE_ROLES = {
  mac: {
    radio: ['AXCheckBox', 'AXRadioButton', 'AXRadioGroup'],
    meter: ['AXUnknown'],
    date: ['AXDateTimeArea'],
    time: ['AXDateTimeArea'],
    datetime: ['AXDateTimeArea'],
    textbox: ['AXTextArea'],
    '*': [],
  },
  ios: { '*': ['control', 'textField', 'button', 'adjustable'] },
  // Android: the Compose controls (androidx.compose semantics: a Material Select is a View
  // with a button, a DatePicker field a View) and the EditText.
  // Material 3's Switch reports android.view.View with a "Switch" role description (also for a
  // `switch` checkbox, which the host draws as a Switch).
  android: {
    combobox: ['View', 'Spinner'],
    date: ['View'],
    time: ['View'],
    datetime: ['View'],
    color: ['View'],
    meter: ['ProgressBar', 'View'],
    progressbar: ['ProgressBar', 'View'],
    radio: ['RadioButton', 'View'],
    switch: ['Switch', 'View'],
    checkbox: ['View'],
    '*': [],
  },
};

/** One line as the diff and the artifacts print it. */
export const formatLine = (l) => `${'  '.repeat(l.depth)}${l.role} "${l.name}"${l.id ? ` #${l.id}` : ''}`;

/** Line diff (LCS) of expected vs actual. */
export function compare(expected, actual, platform) {
  const n = expected.length,
    m = actual.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = same(expected[i], actual[j], platform) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  const diff = [];
  let i = 0,
    j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && same(expected[i], actual[j], platform)) {
      diff.push(`  ${formatLine(expected[i])}`);
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) diff.push(`+ ${formatLine(actual[j++])}`);
    else {
      const e = expected[i++];
      diff.push(`${e.optional ? '?' : '-'} ${formatLine(e)}`);
    }
  }
  return { ok: diff.every((l) => l.startsWith('  ') || l.startsWith('? ')), diff };
}

/** iOS: each container's UIKit container type (VoiceOver's landmark / container rotors), from
 *  the in-process tree (`BakeNativeUIView.accessibilityDump`, page then sheets), in order. */
function iosContainerProblems(expected, inProcess) {
  const want = expected.filter((l) => l.role === 'container').map((l) => `${iosContainerType(l.aria)} "${l.name}"`);
  const got = [];
  const walk = (items) => {
    for (const d of items ?? []) {
      if (d.kind === 'container') got.push(`${d.containerType} "${clean(d.label)}"`);
      walk(d.children);
    }
  };
  walk(inProcess?.page ?? inProcess);
  walk(inProcess?.sheets);
  if (JSON.stringify(want) === JSON.stringify(got)) return [];
  return [`! container types: expected ${JSON.stringify(want)}, host ${JSON.stringify(got)}`];
}

/** The core's sliders (`role: slider`), as `{name, min, max, now, value}`, in tree order. */
export function coreSliders(root) {
  const out = [];
  (function walk(n) {
    if (n.role === 'slider' && n.range) out.push({ name: clean(n.name), ...n.range, value: n.value ?? '' });
    for (const c of n.children ?? []) walk(c);
  })(root);
  return out;
}

/** Whether a platform's value text says `now`: the number itself, or (UISlider's default
 *  accessibilityValue) the percentage of the range. */
export function sliderValueSays(text, s) {
  const t = clean(text);
  if (t === '') return false;
  if (Number.isFinite(Number(t)) && Math.abs(Number(t) - s.now) < 1e-3) return true;
  const pct = /^(-?\d+(?:\.\d+)?)\s*%$/.exec(t);
  return (
    !!pct && s.max > s.min && Math.abs(Number(pct[1]) - Math.round(((s.now - s.min) / (s.max - s.min)) * 100)) < 0.5
  );
}

/** A slider's value must be the same in the core's range, the core's value text (unless
 *  aria-valuetext replaced it) and the platform's slider (macOS AXValue, iOS XCUITest value;
 *  Android's uiautomator dump has none). `hostSliders`: `[{name, value}]`. */
export function sliderProblems(root, hostSliders) {
  const problems = [];
  for (const s of coreSliders(root)) {
    const v = clean(s.value);
    if (v !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v) - s.now) >= 1e-3) {
      problems.push(`slider "${s.name}": core value "${v}" but range now ${s.now}`);
    }
    const h = (hostSliders ?? []).find((x) => clean(x.name) === s.name);
    if (h && !sliderValueSays(h.value, s))
      problems.push(
        `slider "${s.name}": host value "${clean(h.value)}" but core range now ${s.now} (${s.min}..${s.max})`,
      );
  }
  return problems;
}

/** The platform sliders of a dump (`d.host` of macDump / iosDump). */
export function hostSliders(platform, host, snapshotNodes) {
  const out = [];
  if (platform === 'mac') {
    (function walk(n) {
      if (n.role === 'AXSlider') out.push({ name: n.label ?? n.title ?? '', value: n.value });
      for (const c of n.children ?? []) walk(c);
    })(host?.ax ?? {});
  } else if (platform === 'ios' && snapshotNodes) {
    for (const n of snapshotNodes(host?.snapshot ?? {}))
      if (n.type === 'Slider') out.push({ name: n.label ?? '', value: n.value });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

function selftest() {
  const core = {
    role: 'document',
    children: [
      {
        role: 'main',
        children: [
          { role: 'heading', level: 2, name: 'Title', children: [{ role: 'text', name: 'Title' }] },
          {
            role: 'generic',
            children: [
              { role: 'button', name: 'Add', states: { clickable: true }, children: [{ role: 'text', name: 'Add' }] },
            ],
          },
          {
            role: 'list',
            name: 'Items',
            children: [{ role: 'listitem', children: [{ role: 'text', name: 'First' }] }],
          },
          { role: 'textbox', name: 'Email' },
        ],
      },
    ],
  };
  const e = expectedLines(core, 'mac');
  const host = [
    {
      role: 'AXGroup',
      subrole: 'AXLandmarkMain',
      children: [
        { role: 'AXHeading', label: 'Title' },
        { role: 'AXButton', label: 'Add' },
        {
          role: 'AXList',
          label: 'Items',
          children: [{ role: 'AXGroup', children: [{ role: 'AXStaticText', value: 'First' }] }],
        },
        { role: 'AXTextField', label: 'Email' },
      ],
    },
  ];
  const ok = compare(e, macLines(host), 'mac');
  if (!ok.ok) throw new Error(`selftest: equal trees differ\n${ok.diff.join('\n')}`);
  host[0].children.reverse();
  if (compare(e, macLines(host), 'mac').ok) throw new Error('selftest: reordered tree passed');
  host[0].children.reverse();
  host[0].children[1].label = 'Plus';
  if (compare(e, macLines(host), 'mac').ok) throw new Error('selftest: renamed button passed');
  // Slider values: the core's range, its value text and the platform's value agree.
  const rating = {
    role: 'document',
    children: [
      { role: 'slider', name: 'Rating', value: '4', range: { min: 1, max: 5, now: 4 } },
      { role: 'slider', name: 'Volume', value: '60', range: { min: 0, max: 100, now: 60 } },
    ],
  };
  if (
    sliderProblems(rating, [
      { name: 'Rating', value: '4' },
      { name: 'Volume', value: '60%' },
    ]).length
  )
    throw new Error('selftest: equal slider values differ');
  if (!sliderProblems(rating, [{ name: 'Rating', value: '3' }]).length)
    throw new Error('selftest: a host slider at the midpoint passed');
  rating.children[0].range.now = 3;
  if (!sliderProblems(rating, []).length) throw new Error('selftest: a core range now that is not its value passed');
  console.log('a11y-hosts selftest: ok');
}

const artifacts = join(here, '../.e2e/parity5/a11y-hosts');
const bake = join(repo, 'packages/cli/dist/bake.js');
const run = (cmd, args, o = {}) =>
  execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], cwd: repo, maxBuffer: 64 << 20, ...o });

/** macOS: build the variant for mac, run the parity5 host and read its window with the AX API
 *  (ax-dump, an AX client in another process, as Accessibility Inspector). */
async function macDump(variant, dir) {
  const root = join(out, 'variants', variant);
  if (!flag('--no-build')) {
    makeVariant(variant);
    run('node', [
      bake,
      'build',
      '--root',
      root,
      '--target',
      'mac',
      ...(process.env.BAKE_HERMESC ? ['--hermesc', process.env.BAKE_HERMESC] : []),
    ]);
  }
  const raw = join(dir, 'raw');
  mkdirSync(raw, { recursive: true });
  const child = spawn(
    macHost(),
    ['--bundle', join(root, 'dist/mac'), '--size', '390x844', '--scheme', 'light', '--out', raw, '--a11y'],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  try {
    const file = join(raw, 'a11y.json');
    const end = Date.now() + 45000;
    while (!existsSync(file)) {
      if (Date.now() > end || child.exitCode !== null) throw new Error('the parity5 host wrote no a11y.json');
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 300));
    const d = JSON.parse(readFileSync(file, 'utf8'));
    const ax = JSON.parse(
      execFileSync(axDump(), [String(child.pid)], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 60000 }),
    );
    // Focus round trip: an AX client sets AXFocused on a focusable element (FocusRequest to the
    // core, Focus op back), then the app's AXFocusedUIElement must be that element.
    const probe = FOCUS_PROBES[variant];
    const focus = probe
      ? JSON.parse(execFileSync(axDump(), [String(child.pid), '--focus', probe], { encoding: 'utf8', timeout: 30000 }))
      : null;
    return { core: d.core, host: { ax, inProcess: d.host, focus }, actual: macAxLines(ax), focus };
  } finally {
    child.kill();
  }
}

/** mac: the test id of a focusable element whose AXFocused an AX client sets (an ARIA tab: an
 *  element of the host's own, not a platform control). */
const FOCUS_PROBES = { 'app-a11y': 'tab-one' };

let axBin;
function axDump() {
  if (axBin) return axBin;
  axBin = join(out, 'ax-dump');
  const src = join(here, 'mac/ax-dump.swift');
  if (!existsSync(axBin) || !flag('--no-build')) run('swiftc', ['-O', src, '-o', axBin], { stdio: 'inherit' });
  return axBin;
}

let macBin;
function macHost() {
  if (macBin) return macBin;
  const pkg = join(here, 'mac');
  if (!existsSync(pkg)) throw new Error(missingMessage(PARITY5_MAC));
  const scratch = join(out, 'mac-build');
  if (!flag('--no-build'))
    run('swift', ['build', '--package-path', pkg, '--scratch-path', scratch], { stdio: 'inherit' });
  macBin = join(
    execFileSync('swift', ['build', '--package-path', pkg, '--scratch-path', scratch, '--show-bin-path'], {
      encoding: 'utf8',
    }).trim(),
    'Parity5Mac',
  );
  return macBin;
}

async function main() {
  if (flag('--selftest')) return selftest();
  selftest();
  const platform = opt('--platform');
  if (!['mac', 'ios'].includes(platform))
    throw new Error('--platform mac|ios (android: tests/e2e/a11y/android.e2e.ts on the e2e runner)');
  if (platform === 'mac') macHost();
  const only = opt('--only')?.split(',').filter(Boolean);
  const variants = only ?? HOST_VARIANTS.filter((v) => !SKIP[platform]?.includes(v));
  const dump = platform === 'mac' ? macDump : (await import('./a11y-hosts-mobile.ts')).iosDump;
  const rows = [];
  for (const v of variants) {
    const dir = join(artifacts, platform, v);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    try {
      const d = await dump(v, dir, { argv, opt, flag, variants });
      const mobile = platform === 'mac' ? null : await import('./a11y-hosts-mobile.ts');
      const root = d.expectRoot ?? d.core.root;
      const expected = expectedLines(root, platform, d.visible);
      const r = compare(expected, d.actual, platform);
      if (platform === 'ios') r.diff.push(...iosContainerProblems(expected, d.host.inProcess));
      for (const p of d.problems ?? []) r.diff.push(`! ${p}`);
      for (const p of sliderProblems(d.core.root, hostSliders(platform, d.host, mobile?.snapshotNodes)))
        r.diff.push(`! ${p}`);
      if (r.diff.some((l) => l.startsWith('! '))) r.ok = false;
      if (d.focus && d.focus.focused !== d.focus.requested) {
        r.ok = false;
        r.diff.push(
          `! focus: AXFocused on #${d.focus.requested} left AXFocusedUIElement at "${d.focus.focused}" (${JSON.stringify(d.focus)})`,
        );
      }
      writeFileSync(join(dir, 'core.json'), JSON.stringify(d.core, null, 2));
      writeFileSync(join(dir, 'host.json'), typeof d.host === 'string' ? d.host : JSON.stringify(d.host, null, 2));
      writeFileSync(join(dir, 'expected.txt'), expected.map(formatLine).join('\n') + '\n');
      writeFileSync(join(dir, 'actual.txt'), d.actual.map(formatLine).join('\n') + '\n');
      writeFileSync(join(dir, 'diff.txt'), r.diff.join('\n') + '\n');
      rows.push({
        v,
        ok: r.ok,
        n: expected.length,
        bad: r.diff.filter((l) => !l.startsWith('  ') && !l.startsWith('? ')).length,
      });
      console.log(
        `${r.ok ? 'ok  ' : 'FAIL'} ${platform} ${v}: ${expected.length} elements${r.ok ? '' : `, ${rows.at(-1).bad} differing lines (${join(dir, 'diff.txt')})`}`,
      );
      if (!r.ok)
        console.log(
          r.diff
            .filter((l) => !l.startsWith('  ') && !l.startsWith('? '))
            .slice(0, 20)
            .join('\n'),
        );
    } catch (e) {
      rows.push({ v, ok: false, n: 0, bad: -1, error: String(e.message ?? e).split('\n')[0] });
      console.log(`FAIL ${platform} ${v}: ${rows.at(-1).error}`);
    }
  }
  // The iOS leg's agent-device session (bake-a11y) and its XCUITest runner hold the simulator
  // until closed: close them before another run takes it.
  if (platform === 'ios') {
    (await import('./a11y-hosts-mobile.ts')).iosClose(opt('--device'));
    await (
      await import('../agent-device-runner.ts')
    ).cleanup({ session: 'bake-a11y', udid: opt('--device'), log: (l) => console.log(l) });
  }
  const md = [
    `# a11y on ${platform}`,
    '',
    '| variant | result | elements | differing lines |',
    '| --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.v} | ${r.ok ? 'ok' : r.error ? `error: ${r.error}` : 'differs'} | ${r.n} | ${r.bad < 0 ? '-' : r.bad} |`,
    ),
  ].join('\n');
  writeFileSync(join(artifacts, platform, 'summary.md'), md + '\n');
  if (rows.some((r) => !r.ok)) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
