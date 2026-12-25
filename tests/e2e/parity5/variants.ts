// Deterministic test variants of the examples. Each variant is a copy of an example's
// project under tests/e2e/.out/parity5/variants/<name>/ with:
//   - the bundled test face (fonts/BakeParitySans-Regular.ttf, OFL) as the only font: an
//     @font-face on the web, registered by the test hosts on iOS / macOS (native skips
//     @font-face), and `font-family: "Bake Parity Sans"` on every element, no font synthesis
//   - animations, transitions and the caret off
//   - a frozen clock: setInterval never fires, Date.now() / new Date() are fixed, Math.random is
//     seeded (src/parity5-freeze.js, imported first by App.tsrx)
//   - per-variant source patches (which demo screen of examples/app is shown first); a patch
//     whose pattern is gone fails the build instead of silently testing something else
// A React app (`app: 'src/App.tsx'`) gets the same rules in its own entry and stylesheet
// (`styles`), with the project files its build reads (`project`) copied next to src.
// The same files feed every target, so web and native get exactly the same determinism rules.
// Mutations (the self-test's injected differences) are the only one-sided change: they are
// built into extra variants that only native targets load.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReferenceCoverage } from './coverage.ts';
import { insertVariantCss, stageVariantImports } from './variant-imports.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '../../..');
export const out = join(here, '../.out/parity5');
export const FONT_FAMILY = 'Bake Parity Sans';
export const FONT_FILE = join(here, 'fonts/BakeParitySans-Regular.ttf');
/** The faces of the family by the `font-weight` they are declared with. The CSS matching rule picks one. */
export const FONT_FILES = { 400: FONT_FILE, 700: join(here, 'fonts/BakeParitySans-Bold.ttf') };
export const parityFontFaces = (url: (file: string) => string) =>
  Object.entries(FONT_FILES)
    .map(
      ([weight, file]) =>
        `@font-face { font-family: "${FONT_FAMILY}"; src: url("${url(file)}") format("truetype"); font-weight: ${weight}; font-style: normal; }`,
    )
    .join('\n  ');

const NORROW_TAB = (id) => ({
  file: 'src/App.tsrx',
  find: "const DEFAULT_TAB = 'shop';",
  replace: `const DEFAULT_TAB = '${id}';`,
});
const DEMO = (id) => ({
  file: 'src/App.tsrx',
  find: "const DEFAULT_DEMO = 'starter';",
  replace: `const DEFAULT_DEMO = '${id}';`,
});

// codex-relay gives a desktop window the pairing field at every width, the web only in a wide one.
// The web page shows what the target it is compared with shows (`__parity5Target`, web.ts); the
// native code stays as it is. Deciding by width on native would leave the first-screen snapshot,
// which knows one width, with the other panel.
const CODEX_PAIRING_LIKE_TARGET = {
  file: 'src/components/chat/ChatScreen.tsx',
  find: "(import.meta.env.BAKE_TARGET === 'web' && usesExpandedSidebar)",
  replace: `(import.meta.env.BAKE_TARGET === 'web' &&
                (globalThis.__parity5Target
                  ? ['mac', 'windows'].includes(globalThis.__parity5Target)
                  : usesExpandedSidebar))`,
};

// The pairing screen shows its own state only while a relay answers. This stand-in answers inside the
// app: the relay is there and gives an approval code, and the approval never comes, so the screen stays
// still. No request leaves the app: any other address fails (192.0.2.0/24 is for documentation, RFC 5737).
const RELAY_STAND_IN = 'http://192.0.2.1:8787';
const CODEX_RELAY_STAND_IN = {
  file: 'src/lib/codex-relay-api.ts',
  find: '    return await requestWithNetworkTimeout(fetch(url, init), init?.timeoutMs);',
  replace: `    const answers: Record<string, object> = {
      [apiPaths.version]: { ok: true, service: "codex-relay-server", packageName: "codex-relay", packageVersion: "1.0.0" },
      [apiPaths.pair]: { approvalCode: "482915" },
    };
    const path = url.startsWith("${RELAY_STAND_IN}/") ? url.slice("${RELAY_STAND_IN}".length) : "";
    if (path === apiPaths.pairApproval("482915")) return await new Promise<Response>(() => {});
    if (!answers[path]) throw new Error("the stand-in has no answer");
    return new Response(JSON.stringify(answers[path]), { headers: { "content-type": "application/json" } });`,
};

// The Controls demo prints what the native Platform module answers (OS version, a measured
// delay): platform code with a different value per host and run, and no line at all on the web.
// parity5 compares screens without platform code, so the line is off on every target.
const NO_NATIVE_HOST_LINE = {
  file: 'src/Controls.tsrx',
  find: 'if (!platform) return;',
  replace: 'return;',
};

function screen(id: string, component: string) {
  const controls = "import { Controls } from './Controls.tsrx';";
  const branch = "      @case 'controls': {";
  return [
    DEMO(id),
    {
      file: 'src/App.tsrx',
      find: controls,
      replace: `${controls}\nimport { ${component} } from './${component}.tsrx';`,
    },
    {
      file: 'src/App.tsrx',
      find: branch,
      replace: `      @case '${id}': {\n        <${component} />\n      }\n${branch}`,
    },
  ];
}

// Scoped styles on component calls don't reach the View/Text host elements.
// Load the screen's CSS through the gallery stylesheet in this variant only.
const INLINE_SCREEN = [
  ...screen('inline', 'Inline'),
  {
    file: 'src/styles.css',
    find: "@import './controls.css';",
    replace: "@import './controls.css';\n@import './Inline.css';",
  },
];

const INLINE_BORDERS_SCREEN = [
  ...screen('inline-borders', 'InlineBorders'),
  {
    file: 'src/styles.css',
    find: "@import './controls.css';",
    replace: "@import './controls.css';\n@import './InlineBorders.css';",
  },
];

const INLINE_IMAGE_SCREEN = [
  ...screen('inline-image', 'InlineImage'),
  {
    file: 'src/styles.css',
    find: "@import './controls.css';",
    replace: "@import './controls.css';\n@import './InlineImage.css';",
  },
];

const INLINE_BORDERS_RTL_CSS = `/* parity5 inline-borders rtl */
@supports not (-bake-native: true) {
  @font-face { font-family: "Bake Parity Hebrew"; src: url(./fonts/BakeParityHebrew-Regular.ttf) format("truetype"); font-weight: 1 1000; }
}
.inline-borders-demo, .inline-borders-demo * { font-family: "Bake Parity Sans", "Bake Parity Hebrew" !important; }
`;

const IMAGE_FILES = Object.fromEntries(
  ['photo.png', 'photo.jpg', 'photo.webp', 'tall.gif', 'tile.png', 'badge.svg'].map((f) => [
    `src/images/${f}`,
    `screens/images/${f}`,
  ]),
);

// @font-face on every target (screens/FontFace.tsrx): the test faces of the bake-text
// font-face corpus (Inter 4.001 instances, OFL) declared in src/styles.css for web and native alike
// (`fontFaces`: appended after the determinism CSS, outside @supports), bundled by bake build into
// <bundle>/fonts and registered by the host before the first frame.
const FACE_DIR = '../../../native/rust/crates/bake-text/corpus/fonts/face';
const FONT_FACE_CSS = `/* parity5 font-face: the same rules on web and native */
@font-face { font-family: "Bake Face"; src: url(./fonts/BakeFace-Regular.ttf) format("truetype"); font-weight: 400; }
@font-face { font-family: "Bake Face"; src: url(./fonts/BakeFace-Bold.ttf) format("truetype"); font-weight: 700; }
@font-face { font-family: "Bake Face Var"; src: url(./fonts/BakeFaceVar.woff2) format("woff2"); font-weight: 100 900; }
@font-face { font-family: "Bake Face Mixed"; src: url(./fonts/BakeFace-Regular.ttf); unicode-range: U+0-7F; }
@font-face { font-family: "Bake Face Mixed"; src: url(./fonts/BakeFace-Bold.ttf); unicode-range: U+30-39; }
@font-face { font-family: "Bake Face Solo"; src: url(./fonts/BakeFace-Regular.ttf) format("truetype"); font-weight: 400; font-style: normal; }
`;
// Android reads no WOFF2 (css-font-face-format): the same variable face as TrueType.
const FONT_FACE_TTF_CSS = FONT_FACE_CSS.replace(
  'url(./fonts/BakeFaceVar.woff2) format("woff2")',
  'url(./fonts/BakeFaceVar.ttf) format("truetype")',
);

// The right-to-left screen (screens/Rtl.tsrx): Hebrew and Arabic from the parity RTL faces
// (fonts/build_rtl.py, OFL), declared with @font-face for web and native alike and listed after
// Bake Parity Sans, so only Hebrew / Arabic letters fall back to them.
// The faces are registered like Bake Parity Sans: @font-face on the web, the bundle's fonts/ for
// the native hosts (`processFonts`). The Apple hosts' @font-face path applies neither
// -webkit-font-smoothing nor font-synthesis: none yet (a separate fix), so it is not used here.
const RTL_FONT_CSS = `/* parity5 rtl */
@supports not (-bake-native: true) {
  @font-face { font-family: "Bake Parity Hebrew"; src: url(./fonts/BakeParityHebrew-Regular.ttf) format("truetype"); font-weight: 1 1000; }
  @font-face { font-family: "Bake Parity Arabic"; src: url(./fonts/BakeParityArabic-Regular.ttf) format("truetype"); font-weight: 1 1000; }
}
.rtl-demo { gap: 10px; }
.rtl-demo, .rtl-demo * { font-family: "Bake Parity Sans", "Bake Parity Hebrew", "Bake Parity Arabic" !important; }
`;

// A right-to-left document wider than the viewport (screens/RtlRoot.tsrx): `direction: rtl` on
// html makes the root scroller start at the page's right end.
const RTL_ROOT_CSS = `${RTL_FONT_CSS}html { direction: rtl; }
.rtl-root-demo { gap: 10px; }
.rtl-root-demo, .rtl-root-demo * { font-family: "Bake Parity Sans", "Bake Parity Hebrew" !important; }
`;

const GEIST_FILE = '../../../packages/core/fonts/Geist-Variable.ttf';

// One long line: it wraps in the widest window too.
const EDITOR_CONTENT = [
  "import { useState } from 'react';",
  '',
  `// ${'The relay keeps one session for each paired device and sends every message through it in order. '.repeat(4).trim()}`,
  "export type RelayScreen = 'pair' | 'chat';",
  'export default function App() {',
  "  const [screen, setScreen] = useState('pair');",
  '  return renderScreen(screen, setScreen);',
  '}',
].join('\n');
const EDITOR_FILE = {
  binary: false,
  content: EDITOR_CONTENT,
  directory: 'src',
  language: 'tsx',
  name: 'App.tsx',
  path: 'src/App.tsx',
  size: EDITOR_CONTENT.length,
  truncated: false,
  workspacePath: '/workspace/codex-relay',
};

/** name → example dir + patches. `platformUI`: parts drawn by the platform, not by CSS.
 *  `files`: extra sources (variant path → path under tests/e2e/parity5). */
export const VARIANTS = {
  'app-starter': { dir: 'examples/app', patches: [] },
  'app-geist': {
    dir: 'examples/app',
    patches: [],
    fonts: ['Geist'],
    files: { 'src/Geist-Variable.ttf': GEIST_FILE },
    processFonts: [GEIST_FILE],
    css: `@supports not (-bake-native: true) {
  @font-face { font-family: "Geist"; src: url("./Geist-Variable.ttf") format("truetype"); font-weight: 100 900; }
}
* { font-family: "Geist" !important; }
`,
  },
  'app-transit': { dir: 'examples/app', patches: [DEMO('transit')] },
  'app-todo': { dir: 'examples/app', patches: [DEMO('todo')] },
  'app-stats': { dir: 'examples/app', patches: [DEMO('stats')] },
  'app-controls': { dir: 'examples/app', patches: [DEMO('controls'), NO_NATIVE_HOST_LINE] },
  // The controls screen with its `<dialog>` sheet open from the first render: an a11y variant
  // (`a11yOnly`, A11Y_VARIANTS): the sheet's elements, presented in their own window / sheet,
  // with a range in them (Rating, 4). Built for web and Windows (the UI Automation test,
  // a11y/windows.e2e.ts); a11y-hosts.ts builds it itself for the other hosts. No pixel cell.
  'app-controls-sheet': {
    dir: 'examples/app',
    patches: [
      DEMO('controls'),
      NO_NATIVE_HOST_LINE,
      {
        file: 'src/Controls.tsrx',
        find: 'const [sheet, setSheet] = useState(false);',
        replace: 'const [sheet, setSheet] = useState(true);',
      },
    ],
    targets: ['web', 'windows'],
    a11yOnly: true,
  },
  'app-inline': {
    dir: 'examples/app',
    files: { 'src/Inline.tsrx': 'screens/Inline.tsrx', 'src/Inline.css': 'screens/Inline.css' },
    patches: INLINE_SCREEN,
  },
  // Inline text shadows, wrapped rounded pills, per-side border colors and widths, and RTL.
  'app-inline-borders': {
    dir: 'examples/app',
    targets: ['web', 'mac', 'ios', 'android', 'windows'],
    css: INLINE_BORDERS_RTL_CSS,
    fonts: ['Bake Parity Hebrew'],
    processFonts: ['fonts/BakeParityHebrew-Regular.ttf'],
    files: {
      'src/InlineBorders.tsrx': 'screens/InlineBorders.tsrx',
      'src/InlineBorders.css': 'screens/InlineBorders.css',
      'src/fonts/BakeParityHebrew-Regular.ttf': 'fonts/BakeParityHebrew-Regular.ttf',
    },
    patches: INLINE_BORDERS_SCREEN,
  },
  // Images between the words of a text: alone, in a link, in a chip, higher than the line, where the
  // line wraps, moved, framed, and behind an ellipsis. Every target.
  'app-inline-image': {
    dir: 'examples/app',
    files: {
      'src/InlineImage.tsrx': 'screens/InlineImage.tsrx',
      'src/InlineImage.css': 'screens/InlineImage.css',
      ...IMAGE_FILES,
    },
    patches: INLINE_IMAGE_SCREEN,
  },
  // Web and Windows only: the Windows host is the one that maps the semantic tree (UIA) today.
  'app-a11y': {
    dir: 'examples/app',
    files: { 'src/A11y.tsrx': 'screens/A11y.tsrx' },
    patches: screen('a11y', 'A11y'),
    targets: ['web', 'windows'],
  },
  // `hitProbes`: pairs of overlapping elements (data-testid); parity5/hit.ts checks which one a
  // click at the middle of their overlap hits, against Chromium (paint order).
  'app-layout': {
    dir: 'examples/app',
    files: { 'src/Layout.tsrx': 'screens/Layout.tsrx' },
    patches: screen('layout', 'Layout'),
    hitProbes: [
      ['card-three', 'card-two'],
      ['card-two', 'card-one'],
      ['lay-menu', 'lay-sticky'],
      ['lay-pop', 'lay-after'],
      ['lay-badge', 'lay-row'],
    ],
  },
  // z-index and stacking contexts (every target), with hit probes (paint order = hit order).
  'app-stacking': {
    dir: 'examples/app',
    files: { 'src/Stacking.tsrx': 'screens/Stacking.tsrx' },
    patches: screen('stacking', 'Stacking'),
    hitProbes: [
      ['st-a', 'st-b'],
      ['st-c', 'st-b'],
      ['st-flow', 'st-neg'],
      ['st-menu', 'st-card'],
      ['st-in-op', 'st-cover'],
      ['st-in-z0', 'st-cover'],
      ['st-fade', 'st-next'],
      ['st-f1', 'st-f2'],
    ],
  },
  // The top layer and anchor positioning: popovers JS shows after the first render, so the
  // snapshot frame (closed) is not compared (`hydratedOnly`).
  'app-overlay': {
    dir: 'examples/app',
    files: { 'src/Overlay.tsrx': 'screens/Overlay.tsrx' },
    patches: screen('overlay', 'Overlay'),
    hydratedOnly: true,
  },
  // CSS c1 (every host applies the c1 fields and draws the Effects record).
  'css-c1': {
    dir: 'examples/app',
    files: { 'src/CssC1.tsrx': 'screens/CssC1.tsrx' },
    patches: screen('cssc1', 'CssC1'),
    targets: ['web', 'ios', 'mac', 'windows', 'android'],
  },
  // Full CSS paint effects across all five targets (including Android 9).
  'css-c1-paint': {
    dir: 'examples/app',
    files: { 'src/CssC1Paint.tsrx': 'screens/CssC1Paint.tsrx' },
    patches: screen('cssc1paint', 'CssC1Paint'),
    targets: ['web', 'ios', 'mac', 'windows', 'android'],
  },
  // The same screen under the name of the Android baseline.
  'css-c1-paint-android': {
    dir: 'examples/app',
    files: { 'src/CssC1Paint.tsrx': 'screens/CssC1Paint.tsrx' },
    targets: ['web', 'android'],
    patches: screen('cssc1paint', 'CssC1Paint'),
  },
  // Every target.
  images: {
    dir: 'examples/app',
    files: { 'src/Images.tsrx': 'screens/Images.tsrx', ...IMAGE_FILES },
    patches: screen('images', 'Images'),
  },
  // Poster and empty-box layout without playback.
  video: {
    dir: 'examples/app',
    files: { 'src/Video.tsrx': 'screens/Video.tsrx', ...IMAGE_FILES },
    patches: screen('video', 'Video'),
  },
  // @font-face on web, Windows, macOS and iOS (the variable face as WOFF2).
  'font-face': {
    dir: 'examples/app',
    patches: screen('fontface', 'FontFace'),
    targets: ['web', 'windows', 'mac', 'ios'],
    css: FONT_FACE_CSS,
    // The faces' own family names (what Chromium reports) and the CSS names (native).
    fonts: ['Bake Face', 'Bake Face Var', 'Bake Face Mixed', 'Bake Face Solo'],
    files: {
      'src/FontFace.tsrx': 'screens/FontFace.tsrx',
      'src/fonts/BakeFace-Regular.ttf': `${FACE_DIR}/BakeFace-Regular.ttf`,
      'src/fonts/BakeFace-Bold.ttf': `${FACE_DIR}/BakeFace-Bold.ttf`,
      'src/fonts/BakeFaceVar.woff2': `${FACE_DIR}/BakeFaceVar.woff2`,
    },
  },
  'app-engine': {
    dir: 'examples/app',
    files: { 'src/Engine.tsrx': 'screens/Engine.tsrx' },
    patches: screen('engine', 'Engine'),
  },
  // Right to left on every target (CoreText, Android, DirectWrite, and the browser).
  'app-rtl': {
    dir: 'examples/app',
    patches: screen('rtl', 'Rtl'),
    targets: ['web', 'mac', 'ios', 'android', 'windows'],
    css: RTL_FONT_CSS,
    fonts: ['Bake Parity Hebrew', 'Bake Parity Arabic'],
    processFonts: ['fonts/BakeParityHebrew-Regular.ttf', 'fonts/BakeParityArabic-Regular.ttf'],
    files: {
      'src/Rtl.tsrx': 'screens/Rtl.tsrx',
      'src/fonts/BakeParityHebrew-Regular.ttf': 'fonts/BakeParityHebrew-Regular.ttf',
      'src/fonts/BakeParityArabic-Regular.ttf': 'fonts/BakeParityArabic-Regular.ttf',
    },
  },
  // The page of a right-to-left document overflows the viewport: the root scroller starts at
  // its right end.
  'app-rtl-root': {
    dir: 'examples/app',
    patches: screen('rtl-root', 'RtlRoot'),
    targets: ['web', 'mac', 'ios', 'android', 'windows'],
    css: RTL_ROOT_CSS,
    fonts: ['Bake Parity Hebrew'],
    processFonts: ['fonts/BakeParityHebrew-Regular.ttf'],
    files: {
      'src/RtlRoot.tsrx': 'screens/RtlRoot.tsrx',
      'src/fonts/BakeParityHebrew-Regular.ttf': 'fonts/BakeParityHebrew-Regular.ttf',
      'src/fonts/BakeParityArabic-Regular.ttf': 'fonts/BakeParityArabic-Regular.ttf',
    },
  },
  // The same screen on Android, the variable face as TrueType.
  'font-face-ttf': {
    dir: 'examples/app',
    patches: screen('fontface', 'FontFace'),
    targets: ['web', 'android'],
    css: FONT_FACE_TTF_CSS,
    fonts: ['Bake Face', 'Bake Face Var', 'Bake Face Mixed', 'Bake Face Solo'],
    files: {
      'src/FontFace.tsrx': 'screens/FontFace.tsrx',
      'src/fonts/BakeFace-Regular.ttf': `${FACE_DIR}/BakeFace-Regular.ttf`,
      'src/fonts/BakeFace-Bold.ttf': `${FACE_DIR}/BakeFace-Bold.ttf`,
      'src/fonts/BakeFaceVar.ttf': `${FACE_DIR}/BakeFaceVar.ttf`,
    },
  },
  navigation: { dir: 'examples/navigation', patches: [], platformUI: 'header' },
  // The tab bar (TabBar) under the header: native on iOS/Android, shared CSS on web/macOS/Windows.
  tabs: {
    dir: 'examples/tabs',
    patches: [],
    platformUI: 'tabBar',
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
  },
  // @bake-native/octane/ui (the Universal components): web, macOS and Windows draw them with the same CSS,
  // so the whole page is compared, the CSS header and tab bar included.
  // iOS and Android follow when their hosts take the Universal tree.
  ui: { dir: 'examples/ui', patches: [], platformUI: 'header', targets: ['web', 'mac', 'windows'] },
  'ui-about': {
    dir: 'examples/ui',
    patches: [
      {
        file: 'src/App.tsrx',
        find: "const DEFAULT_TAB = 'controls';",
        replace: `const DEFAULT_TAB = 'about';
const WEB_SWIFT_UI_CARD =
  import.meta.env.BAKE_TARGET === 'web' && (globalThis.__parity5Target ?? 'ios') === 'ios';`,
      },
      // By nature not compared: only iOS draws the SwiftUI card, so the web page leaves it out for every other target.
      {
        file: 'src/App.tsrx',
        find: "import.meta.env.BAKE_TARGET === 'web') {",
        replace: "(import.meta.env.BAKE_TARGET === 'web' && WEB_SWIFT_UI_CARD)) {",
      },
    ],
    platformUI: 'header',
    targets: ['web', 'windows'],
  },
  'swift-ui': { dir: 'examples/swift-ui', patches: [], platformUI: 'swiftUI' },
  // The SwiftUI sheet open at launch: its BakeView (CSS inside SwiftUI) is on screen, so the
  // BakeView content check (compare.ts platformContent) runs on a real screen.
  'swift-ui-sheet': {
    dir: 'examples/swift-ui',
    platformUI: 'swiftUI',
    patches: [
      {
        file: 'src/App.tsrx',
        find: 'const [sheet, setSheet] = useState(false);',
        replace: 'const [sheet, setSheet] = useState(true);',
      },
    ],
  },
  // The promo app (examples/norrow): each tab as the first screen. Its refresh and live delivery
  // start on a tap only, so every tab is still; the header is the system navigation bar.
  // Real-app states: Shop and Browse are compared again after the page scrolled (Browse's
  // List renders other rows for the new window); Orders while a delivery is tracked and the
  // courier's signal is lost (the initial signal values a running delivery has at that tick).
  'norrow-shop': { dir: 'examples/norrow', patches: [], platformUI: 'header', innerScroll: { root: [0, 360] } },
  'norrow-browse': {
    dir: 'examples/norrow',
    patches: [NORROW_TAB('browse')],
    platformUI: 'header',
    innerScroll: { root: [0, 900] },
  },
  'norrow-orders': { dir: 'examples/norrow', patches: [NORROW_TAB('orders')], platformUI: 'header' },
  'norrow-orders-lost': {
    dir: 'examples/norrow',
    platformUI: 'header',
    patches: [
      NORROW_TAB('orders'),
      {
        file: 'src/store.tsrx',
        find: "signal$('idle', { key: 'norrow:track' })",
        replace: "signal$('lost', { key: 'norrow:track' })",
      },
      {
        file: 'src/store.tsrx',
        find: "signal$('', { key: 'norrow:lastSeen' })",
        replace: "signal$('Last seen 20 s ago', { key: 'norrow:lastSeen' })",
      },
    ],
  },
  // The market app (examples/showcase): the list after the page scrolled 1,200 px (List
  // rebinds its rows), the Losers filter, and the Motion tab (gradient cards; animations are off).
  // shadcn/ui (app-owned @octanejs/shadcn components, Tailwind v4 output lowered by tailwind.ts).
  // `nodeModules`: the variant resolves the example's own dependencies (@octanejs/shadcn/cn,
  // class-variance-authority) through a link to its node_modules.
  shadcn: { dir: 'examples/shadcn', patches: [], nodeModules: true },
  'shadcn-account': {
    dir: 'examples/shadcn',
    nodeModules: true,
    patches: [{ file: 'src/App.tsrx', find: "useState('notifications')", replace: "useState('account')" }],
  },
  // Its overlays open after the first render (popovers in the top layer): the account menu
  // anchored to the avatar, and the invite dialog over its backdrop.
  'shadcn-menu': {
    dir: 'examples/shadcn',
    nodeModules: true,
    hydratedOnly: true,
    patches: [
      {
        file: 'src/App.tsrx',
        find: 'const [popup, setPopup] = useState(null);',
        replace: "const [popup, setPopup] = useState({ kind: 'account' });",
      },
    ],
  },
  'shadcn-dialog': {
    dir: 'examples/shadcn',
    nodeModules: true,
    hydratedOnly: true,
    patches: [
      {
        file: 'src/App.tsrx',
        find: "const [overlay, setOverlay] = useState('');",
        replace: "const [overlay, setOverlay] = useState('invite');",
      },
    ],
  },
  // Orbit initializes its GPU device after hydration. Compare the arena before and after a hit.
  // `readyText`: both sides wait for this text before they measure or tap.
  webgpu: {
    dir: 'examples/webgpu',
    project: ['bake.config.ts', 'bake-modules.json'],
    app: 'src/App.tsx',
    styles: 'src/style.css',
    nodeModules: true,
    hydratedOnly: true,
    readyText: 'FIRE TO ENGAGE',
    patches: [{ file: 'src/frames.ts', find: 'const running = active(p);', replace: 'const running = false;' }],
    actionStates: [{ suffix: 'first-hit', actions: [{ tap: 'fire' }] }],
  },
  // React Native drop-in migration example (examples/rn-migration): Platform.OS is fixed to a
  // constant string in the variant so the title text is deterministic across every target.
  // `hydratedOnly`: App.tsx interpolates runtime `Dimensions.get('window').width` ("{width}dp")
  // and branches `width > 600 && styles.headerWide` in JS, so a single static baked frame at the
  // build-time viewport (800/393) cannot match all three runtime window widths (390/820/1280).
  'rn-migration': {
    dir: 'examples/rn-migration',
    webVisibleText: 'Asset #1',
    app: 'src/App.tsx',
    project: ['bake.config.ts'],
    hydratedOnly: true,
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/App.tsx',
        find: 'RN Drop-in Markets ({Platform.OS})',
        replace: 'RN Drop-in Markets (parity)',
      },
    ],
  },
  // Dedicated RN parity corner-case suite (View/Text defaults, flex, nested Text inheritance,
  // numberOfLines, spacing shorthands, hairlineWidth, aspectRatio, borderRadius+overflow:hidden,
  // shadow/elevation, ScrollView, List, Modal, SafeAreaView, unstyled nested Views without
  // view flattening).
  'rn-parity-suite': {
    dir: 'tests/rn-parity-suite/app',
    app: 'src/App.tsx',
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [],
    actionStates: [{ suffix: 'modal-open', actions: [{ tap: 'rn-modal-trigger' }] }],
  },
  // Track C2.1: codex-relay Pairing & ConnectionBanner screen (1:1 upstream source port).
  'codex-relay-pair': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: `initialRoute = { pathname: "/pair", params: { serverUrl: "${RELAY_STAND_IN}", serverPublicKey: "stand-in" } },`,
      },
      CODEX_RELAY_STAND_IN,
      CODEX_PAIRING_LIKE_TARGET,
    ],
    // The first frame, before the answer, is not compared here. At phone and tablet size it is the one
    // of codex-relay-chat, which compares it. At desktop size that one has a sidebar, so no cell does.
    hydratedOnly: true,
    readyText: 'Waiting for approval',
  },
  // Track C2.2 + C2.3: codex-relay Main Chat Shell, Timeline, Composer, Control Rail & Sheets
  'codex-relay-chat': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [CODEX_PAIRING_LIKE_TARGET],
  },
  // Track C2.5: codex-relay Settings screen
  'codex-relay-settings': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/settings", params: {} },',
      },
    ],
  },
  // Track C2.6: codex-relay Workspace Preview Surface
  'codex-relay-preview': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/preview", params: {} },',
      },
      {
        file: 'src/app/(drawer)/preview.tsx',
        find: 'if (!import.meta.env.DEV) {',
        replace: 'if (false) {',
      },
    ],
  },
  // Track C2.7: codex-relay Fullscreen Workspace File Editor
  'codex-relay-editor': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/workspace-file-editor", params: { path: "src/App.tsx" } },',
      },
      // The file comes from a server the parity run does not have.
      {
        file: 'src/app/workspace-file-editor.tsx',
        find: '    staleTime: 10_000,',
        replace: `    initialData: ${JSON.stringify(EDITOR_FILE)},\n    staleTime: Infinity,`,
      },
      // The desktop editor on every target: a text field instead of a web page in a WebView, whose
      // pixels are not compared. No cell covers the WebView editor that phones really show.
      {
        file: 'src/components/chat/workspace-preview/WorkspaceCodeWebView.tsx',
        find: 'if (import.meta.env.BAKE_TARGET === "mac" || import.meta.env.BAKE_TARGET === "windows") {',
        replace: 'if (true) {',
      },
    ],
  },
  // React View and Text with class rules over their defaults (tests/view-defaults): an absolute
  // View with a border, a row View, a Text with its own font size and white-space, each beside
  // the same class on a div or span; a View with aria-hidden is out of the accessibility tree.
  'react-view-defaults': {
    dir: 'tests/view-defaults/app',
    app: 'src/App.tsx',
    patches: [],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
  },
  showcase: { dir: 'examples/showcase', patches: [], innerScroll: { root: [0, 1200] } },
  'showcase-losers': {
    dir: 'examples/showcase',
    patches: [{ file: 'src/App.tsrx', find: "useState('all')", replace: "useState('down')" }],
  },
  'showcase-motion': {
    dir: 'examples/showcase',
    patches: [{ file: 'src/App.tsrx', find: "useState('markets')", replace: "useState('motion')" }],
  },
  // A mail app (tests/inbox): mostly text (a message list, a reading pane with mixed inline styles,
  // a numbered list, a line break), two columns from 760 px; scrolled to the reading pane; and its
  // settings form (text fields, picker, radios, switches).
  inbox: { dir: 'tests/inbox', patches: [], innerScroll: { root: [0, 700] } },
  'inbox-settings': {
    dir: 'tests/inbox',
    patches: [
      { file: 'src/App.tsrx', find: "const DEFAULT_VIEW = 'inbox';", replace: "const DEFAULT_VIEW = 'settings';" },
    ],
  },
  // Inner scroll containers: a list, a card strip and a nested panel, each its own
  // scroll view on every native target.
  // `innerScroll`: after the hydrated screen, these containers (data-testid → [x, y] CSS px) are
  // scrolled (native: as the user would; Chromium: scrollLeft / scrollTop) and the screen is
  // compared again (the `-scrolled` cells). The list's onScroll writes its scrollTop into the page.
  scroll: {
    dir: 'tests/scroll',
    patches: [],
    innerScroll: { list: [0, 60], strip: [60, 0], panel: [0, 60], tail: [0, 50] },
  },
  // The line box sits below the home-indicator inset, but its accents paint into the viewport.
  // After the jump the SVG sits above the navigation bar. Its shadow lands below the system
  // scroll-edge effect, within the region the parity runner compares against Chromium.
  'viewport-raster-ink': {
    oneCell: true,
    targets: ['ios', 'web'],
    patches: [],
    gen: {
      markup:
        '<text class="accent" testID="accent">ÁÁ</text><view class="shadow" testID="shadow"><svg width="100" height="16" viewBox="0 0 100 16"><rect width="100" height="16" fill="#ff4400" /></svg></view>',
      css: `html, body { margin: 0; }
.case { position: relative; height: 3200px; background-color: white; }
.accent { position: absolute; top: calc(100vh + 50px); left: 16px; height: 10px; font-size: 180px; line-height: 10px; color: #aa0000; white-space: nowrap; }
.shadow { position: absolute; top: 1360px; left: 120px; width: 100px; height: 16px; box-shadow: 0 300px 0 #0088ff; }
.shadow > * { display: block; }`,
    },
    innerScroll: { root: [0, 1600 + 1 / 3] },
  },
  // position: sticky / fixed: a sticky page bar and group headers, a sticky header and
  // footer in an inner list, a sticky label in a strip, a fixed footer. `root` in `innerScroll`
  // scrolls the page itself.
  sticky: { dir: 'tests/sticky', patches: [], innerScroll: { root: [0, 420], list: [0, 200], strip: [150, 0] } },
  // The 13 Chromium cases of bake-document/tests/sticky (cases.json), one variant each (`sticky-case-*`,
  // below): every scroll state of the case is its own cell (`scrollStates`), one size, light.
  ...stickyCases(),
  'rounded-full': {
    oneCell: true,
    patches: [],
    gen: {
      markup: '<view class="rounded-full pill" /><view class="rounded-full circle" />',
      css: `.case { display: flex; flex-direction: row; gap: 16px; padding: 16px; }
.rounded-full { border-radius: 3.40282e38px; width: 56px; height: 56px; background: #2563eb; }
.pill { box-sizing: content-box; width: 112px; border: 1px solid transparent; }`,
    },
  },
};

/**
 * Sticky / fixed test cases (tests/e2e/parity5/sticky-cases.json) as
 * apps: the case's elements in a 400 px wide `view` (Chromium's `#root` there), every element a
 * `testID` (a scroll key or n<index>) and a background. Each scroll
 * state after the first is a cell of its own (`root` scrolls the page, other keys the container
 * with that test id); the reference is Chromium at the device viewport, as for every variant.
 */
function stickyCases() {
  const data = JSON.parse(readFileSync(join(repo, 'tests/e2e/parity5/sticky-cases.json'), 'utf8'));
  const out = {};
  for (const c of data.cases) {
    const states = c.states.map((st) =>
      Object.fromEntries(Object.entries(st).map(([k, v]) => [k, typeof v === 'number' ? [0, v] : v])),
    );
    out[`sticky-case-${c.id.replaceAll('_', '-')}`] = {
      gen: {
        css: `${data.base}
${c.css}`,
        markup: c.markup,
      },
      patches: [],
      oneCell: true,
      // The first state is scroll 0 (the plain cell).
      scrollStates: states.slice(1),
    };
  }
  return out;
}

/** Scroll cells of variant `v`: `[{ suffix, innerScroll }]` (`scrollStates`, else `innerScroll`). */
export function scrollCells(v) {
  const d = VARIANTS[v];
  if (d?.scrollStates) return d.scrollStates.map((st, i) => ({ suffix: `scrolled${i + 1}`, innerScroll: st }));
  return d?.innerScroll ? [{ suffix: 'scrolled', innerScroll: d.innerScroll }] : [];
}

/** Stateful action cells of variant `v`: `[{ suffix, actions }]` (`actionStates`, else `actions`). */
export function actionCells(v) {
  const d = VARIANTS[v];
  if (d?.actionStates) return d.actionStates;
  return d?.actions ? [{ suffix: 'acted', actions: d.actions }] : [];
}

/** Whether variant `v` is built and compared on target `t` (no `targets`: every target). */
export const onTarget = (v, t) => !VARIANTS[v]?.targets || VARIANTS[v].targets.includes(t);

/** The self-test ("prove it"): three deliberate differences built into native only.
 *  Each must be reported at node level, then the clean run must not report them. */
export const MUTATIONS = {
  'app-starter+mutated': {
    base: 'app-starter',
    css: `
/* parity5 self-test: injected on native only */
.brand { padding-left: 1px !important; }                                    /* 1 px padding */
@media (prefers-color-scheme: dark) { .brand-note { color: #ff3b30 !important; } }  /* one dark colour */
.lede { max-width: 200px !important; }                                      /* one line break */
`,
    expect: [
      { what: '1 px padding', selector: '.brand', check: 'rect' },
      { what: 'dark colour', selector: '.brand-note', check: 'color', scheme: 'dark' },
      { what: 'line break', selector: '.lede', check: 'rect' },
    ],
  },
};

// Web-only rules sit in @supports not (-bake-native: true) (native skips @font-face and has no
// caret to hide in a snapshot). `font-synthesis: none` is for both sides: Windows and Android
// draw a synthetic bold for `auto` as Chromium does, so a one-sided rule compared fake bold with
// the regular face.
const DETERMINISM_CSS = (faces) => `/* parity5 determinism (tests/e2e/parity5/variants.ts) */
@supports not (-bake-native: true) {
  ${faces}
  * { caret-color: transparent !important; }
}
* { font-family: "${FONT_FAMILY}" !important; font-synthesis: none !important; transition: none !important; animation: none !important; }
`;

const FREEZE_JS = `// parity5 frozen clock (tests/e2e/parity5/variants.ts): timers that tick never fire, time and
// randomness are fixed, so the post-hydration screen is the first commit's screen.
const T0 = Date.UTC(2026, 0, 15, 9, 41, 0);
const RealDate = Date;
class FrozenDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [T0])); }
  static now() { return T0; }
  toLocaleDateString() { return \`\${this.getUTCMonth() + 1}/\${this.getUTCDate()}/\${this.getUTCFullYear()}\`; }
}
globalThis.Date = FrozenDate;
let seed = 7;
Math.random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000);
globalThis.setInterval = () => 0;
globalThis.clearInterval = () => {};
`;

function patch(root, p, name) {
  const f = join(root, p.file);
  const src = readFileSync(f, 'utf8');
  if (!src.includes(p.find))
    throw new Error(
      `parity5 variant ${name}: ${p.file} no longer contains ${JSON.stringify(p.find)}; update tests/e2e/parity5/variants.ts`,
    );
  writeFileSync(f, src.replace(p.find, p.replace));
}

/** Writes the variant project and returns its root. */
export function makeVariant(name) {
  const mutation = MUTATIONS[name];
  const v = VARIANTS[mutation ? mutation.base : name];
  if (!v) throw new Error(`unknown parity5 variant ${name}`);
  const root = join(out, 'variants', name);
  // Sources are rewritten; dist/<target> of other targets' builds is kept (each bake build
  // replaces only its own target directory).
  for (const d of ['src', 'fonts', 'native']) rmSync(join(root, d), { recursive: true, force: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  if (v.gen) {
    // A generated case (stickyCases): the fixture app's package, the case's markup and CSS.
    cpSync(join(repo, 'tests/sticky/package.json'), join(root, 'package.json'));
    writeFileSync(
      join(root, 'src/App.tsrx'),
      `// ${name} (generated by tests/e2e/parity5/variants.ts)\nexport function App() @{\n  <view accessibilityRole="main" class="case" testID="case">${v.gen.markup}</view>\n}\n`,
    );
    writeFileSync(join(root, 'src/styles.css'), v.gen.css);
  } else {
    cpSync(join(repo, v.dir, 'src'), join(root, 'src'), { recursive: true });
    cpSync(join(repo, v.dir, 'package.json'), join(root, 'package.json'));
    // The package's native module schema (`bakenative.package.schema`): without it a strict AOT
    // build of an app that calls its own native modules (norrow's NorrowShare) is refused.
    const schema = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).bakenative?.package?.schema;
    if (schema && existsSync(join(repo, v.dir, schema))) cpSync(join(repo, v.dir, schema), join(root, schema));
    // The app's native modules (native/<name>/<Name>.native.ts): a module the app calls without
    // its spec is a build error.
    if (existsSync(join(repo, v.dir, 'native')))
      cpSync(join(repo, v.dir, 'native'), join(root, 'native'), { recursive: true });
    // Project files the app's build reads (`project`: bake.config.ts, the PostCSS config, assets).
    for (const f of v.project ?? []) cpSync(join(repo, v.dir, f), join(root, f), { recursive: true });
  }
  if (v.nodeModules && !existsSync(join(root, 'node_modules')))
    symlinkSync(join(repo, v.dir, 'node_modules'), join(root, 'node_modules'), 'junction');
  for (const [to, from] of Object.entries<string>(v.files ?? {})) {
    mkdirSync(dirname(join(root, to)), { recursive: true });
    cpSync(join(here, from), join(root, to));
  }
  for (const p of v.patches) patch(root, p, name);
  // The face: next to the CSS for the web build (Vite hashes it into assets/), and in fonts/ for
  // the native bundle directory (the test hosts register every fonts/*.ttf before launching).
  mkdirSync(join(root, 'fonts'), { recursive: true });
  for (const file of Object.values(FONT_FILES))
    for (const dir of ['src', 'fonts']) cpSync(file, join(root, dir, basename(file)));
  // More faces the native hosts register for the process (`processFonts`, as Bake Parity Sans).
  for (const f of v.processFonts ?? []) cpSync(join(here, f), join(root, 'fonts', basename(f)));
  const css = join(root, v.styles ?? 'src/styles.css');
  const base = existsSync(css) ? readFileSync(css, 'utf8') : '';
  const rules = DETERMINISM_CSS(parityFontFaces((file) => `./${basename(file)}`)) + (v.css ?? '');
  writeFileSync(css, insertVariantCss(base, rules) + (mutation?.css ?? ''));
  writeFileSync(join(root, 'src/parity5-freeze.js'), FREEZE_JS);
  const app = join(root, v.app ?? 'src/App.tsrx');
  writeFileSync(app, `import './parity5-freeze.js';\n` + readFileSync(app, 'utf8'));
  if (!v.gen) stageVariantImports(join(repo, v.dir), root, [app, css]);
  return root;
}

export const ALL = Object.keys(VARIANTS);
checkReferenceCoverage(
  ALL,
  ALL.filter((name) => onTarget(name, 'web')),
);
/** SwiftUI is iOS only (`swift-ui`, `swift-ui-sheet`); the platform tab bar is not drawn on Windows (CSS bar there). */
export const MAC_NOT_APPLICABLE = ALL.filter((v) => VARIANTS[v].platformUI === 'swiftUI');
export const ANDROID_NOT_APPLICABLE = ALL.filter((v) => VARIANTS[v].platformUI === 'swiftUI');
export const ANDROID_VARIANTS = ALL.filter((v) => !ANDROID_NOT_APPLICABLE.includes(v) && onTarget(v, 'android'));
export const WINDOWS_NOT_APPLICABLE = ALL.filter((v) => VARIANTS[v].platformUI === 'swiftUI');
export const WINDOWS_VARIANTS = ALL.filter(
  (v) => !WINDOWS_NOT_APPLICABLE.includes(v) && onTarget(v, 'windows') && !VARIANTS[v].a11yOnly,
);
/** The screens the Windows UI Automation test (a11y/windows.e2e.ts) opens in the desktop host. */
export const A11Y_VARIANTS = ['app-a11y', 'app-controls-sheet'];
