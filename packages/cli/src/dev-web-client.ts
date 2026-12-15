// Generates the browser dev client module (`bake:dev-client`) served by `bake dev --target web`:
//   1. React Fast Refresh hook injection (when renderer is React)
//   2. HMR settle & `/__bake/shown` reporting
//   3. Shadow-DOM StyleSeed Swiss Diagnostic Ledger (`<bake-error-overlay>`) for syntax, fail-closed,
//      build, HMR, runtime, and unhandled rejection errors (all dynamic text via textContent — no HTML injection)
//   4. Optional dev-only runtime preambles contributed by `BakePlugin.configureDevTools()`.
import { appUnmountedFrom, WEB_APP_ROOT_ID } from './dev-overlay-app-state.ts';
import { hotUpdateRunsScript, overlayDismissalTable, SERVER_ERROR_CLOSES_AS } from './dev-overlay-dismissal.ts';
import { renderAgainAfterUpdate } from './dev-render-again.ts';
import { SYNTAX_COLORS_DARK, SYNTAX_COLORS_LIGHT } from './devtools/syntax-highlight.ts';

export interface WebDevClientOptions {
  react: boolean;
  reactRefreshUrl: string;
  devtoolsWsPath?: string;
  webDevPreamble?: string;
}

function syntaxCssVars(palette: Record<string, string>): string {
  return Object.entries(palette)
    .map(([k, v]) => `--tk-${k}: ${v};`)
    .join('\n      ');
}

export function createWebDevClientSource(opts: WebDevClientOptions): string {
  const refreshPreamble = opts.react
    ? `import { injectIntoGlobalHook } from ${JSON.stringify(opts.reactRefreshUrl)};
injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
`
    : '';

  const darkTokens = syntaxCssVars(SYNTAX_COLORS_DARK);
  const lightTokens = syntaxCssVars(SYNTAX_COLORS_LIGHT);

  return `${refreshPreamble}// ---- BakeNative StyleSeed Swiss Diagnostic Ledger (<bake-error-overlay>) ----
const OVERLAY_TAG = 'bake-error-overlay';
let build = window.__bakeBuild;
let overlayTheme = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
let activeOverlayState = null;
// The kind of error the overlay shows, and the kinds each passing round closes (see dev-overlay-dismissal.ts).
let overlayKind = null;
const OVERLAY_CLOSED_BY = ${JSON.stringify(overlayDismissalTable())};
const SERVER_ERROR_CLOSES_AS = ${JSON.stringify(SERVER_ERROR_CLOSES_AS)};
const hotUpdateRunsScript = ${hotUpdateRunsScript.toString()};
// Whether the app is still on the page behind the overlay (see dev-overlay-app-state.ts).
const APP_ROOT_ID = ${JSON.stringify(WEB_APP_ROOT_ID)};
const appUnmountedFrom = ${appUnmountedFrom.toString()};
let pendingMountListener = null;
let previousFocusedEl = null;
let appRootObserver = null;

function paintStateChip(chip) {
  const unmounted = appUnmountedFrom(document.getElementById(APP_ROOT_ID));
  chip.className = unmounted ? 'state-chip lost' : 'state-chip';
  chip.textContent = unmounted ? 'App unmounted' : '✓ App state kept';
}

function openInEditor(file, line, column) {
  if (!file) return;
  fetch('/__bake/open-editor', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ file, line: line || 1, column: column || 1 }),
  }).catch(() => {});
}

function sharedIndent(lines) {
  let min = Infinity;
  for (const row of lines) {
    const text = row && typeof row.text === 'string' ? row.text : '';
    if (!text.trim()) continue;
    const m = /^[ \\t]*/.exec(text);
    const len = m ? m[0].length : 0;
    if (len < min) min = len;
  }
  return min === Infinity ? 0 : min;
}

function caretPrefix(rawLine, indent, column) {
  const end = Math.max(indent, (column || 1) - 1);
  let out = '';
  for (let i = indent; i < end; i++) {
    out += rawLine && rawLine[i] === '\\t' ? '\\t' : ' ';
  }
  return out;
}

function categoryInfo(category, kind) {
  const key = category || kind || 'runtime';
  if (key === 'syntax') return { label: 'SYNTAX ERROR', mode: 'mode-syntax' };
  if (key === 'failClosed') return { label: 'FAIL-CLOSED', mode: 'mode-failclosed' };
  if (key === 'build') return { label: 'BUILD ERROR', mode: 'mode-syntax' };
  if (key === 'hmr') return { label: 'HMR ERROR', mode: 'mode-runtime' };
  if (key === 'unhandledRejection') return { label: 'UNHANDLED REJECTION', mode: 'mode-runtime' };
  return { label: 'RUNTIME ERROR', mode: 'mode-runtime' };
}

function buildOverlayElement(payload) {
  const host = document.createElement(OVERLAY_TAG);
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  host.setAttribute('aria-label', payload.title || 'BakeNative Dev Diagnostics');
  const shadow = host.attachShadow({ mode: 'open' });

  const items = Array.isArray(payload.items) && payload.items.length
    ? payload.items
    : [{
        category: payload.category || payload.kind,
        ruleId: payload.ruleId,
        title: payload.title || payload.message || 'Unexpected error',
        message: payload.message || '',
        hint: payload.hint,
        file: payload.codeFrame && payload.codeFrame.file,
        line: payload.codeFrame && payload.codeFrame.line,
        column: payload.codeFrame && payload.codeFrame.column,
        codeFrame: payload.codeFrame || null,
      }];

  let selectedIndex = 0;

  const style = document.createElement('style');
  style.textContent = \`
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483647;
    }
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      background: var(--backdrop);
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: 28px 16px;
      overflow-y: auto;
      box-sizing: border-box;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
    }
    .backdrop.theme-dark {
      --backdrop: rgba(8, 7, 6, 0.78);
      --rail: #151413;
      --surface: #1a1817;
      --code-bg: #11100f;
      --well: #23201e;
      --well-hover: #2d2927;
      --border: #2c2826;
      --border-strong: #3e3835;
      --ink: #f7f3f1;
      --ink-2: #b8aeaa;
      --ink-3: #857b77;
      --gutter: #665d59;
      --ok: #4ade80;
      --ok-bg: rgba(74, 222, 128, 0.10);
      --ok-border: rgba(74, 222, 128, 0.28);
      --lost: #f87171;
      --lost-bg: rgba(248, 113, 113, 0.10);
      --lost-border: rgba(248, 113, 113, 0.28);
      --primary: #bd3400;
      --primary-hover: #e44100;
      --primary-fg: #fffbf9;
      --shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
      --focus: #ffa657;
      ${darkTokens}
    }
    .backdrop.theme-light {
      --backdrop: rgba(15, 10, 9, 0.36);
      --rail: #faf5f2;
      --surface: #fffcfb;
      --code-bg: #ffffff;
      --well: #f7f1ee;
      --well-hover: #efe5e0;
      --border: #ded2cc;
      --border-strong: #c9b6b0;
      --ink: #0f0a09;
      --ink-2: #564e4b;
      --ink-3: #7a706c;
      --gutter: #948984;
      --ok: #006425;
      --ok-bg: #ebf7ef;
      --ok-border: #b5dfc4;
      --lost: #902824;
      --lost-bg: #fdf0ef;
      --lost-border: #e7b1ae;
      --primary: #bd3400;
      --primary-hover: #e44100;
      --primary-fg: #fffbf9;
      --shadow: 0 18px 48px rgba(15, 10, 9, 0.18);
      --focus: #8a4c00;
      ${lightTokens}
    }
    .mode-syntax.theme-dark { --ac: #ff7b54; --ac-bar: #ef4c16; --ac-bg: rgba(239, 76, 22, 0.16); --ac-line: rgba(239, 76, 22, 0.15); --ac-border: rgba(255, 103, 60, 0.36); }
    .mode-syntax.theme-light { --ac: #bd3400; --ac-bar: #ef4c16; --ac-bg: #fff0eb; --ac-line: #fde7df; --ac-border: #f2b9a5; }
    .mode-failclosed.theme-dark { --ac: #ffb44c; --ac-bar: #e68200; --ac-bg: rgba(230, 130, 0, 0.16); --ac-line: rgba(230, 130, 0, 0.15); --ac-border: rgba(255, 166, 87, 0.36); }
    .mode-failclosed.theme-light { --ac: #8a4c00; --ac-bar: #e68200; --ac-bg: #fff4e2; --ac-line: #fdecd0; --ac-border: #ebc585; }
    .mode-runtime.theme-dark { --ac: #f87171; --ac-bar: #ef4444; --ac-bg: rgba(239, 68, 68, 0.16); --ac-line: rgba(239, 68, 68, 0.15); --ac-border: rgba(248, 113, 113, 0.36); }
    .mode-runtime.theme-light { --ac: #902824; --ac-bar: #c8322c; --ac-bg: #fdf0ef; --ac-line: #fae0de; --ac-border: #e7b1ae; }
    * { box-sizing: border-box; }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .modal {
      width: min(940px, 100%);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-top: 3px solid var(--ac-bar);
      border-radius: 10px;
      box-shadow: var(--shadow);
      overflow: hidden;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 9px 16px;
      background: var(--rail);
      border-bottom: 1px solid var(--border);
      flex-wrap: wrap;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      font-weight: 700;
      color: var(--ink);
      letter-spacing: -0.01em;
    }
    .brand-sq {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      background: var(--ac-bar);
      flex-shrink: 0;
    }
    .topbar-right {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .meta {
      font-size: 11.5px;
      color: var(--ink-2);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .state-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      color: var(--ok);
      background: var(--ok-bg);
      border: 1px solid var(--ok-border);
    }
    .state-chip.lost {
      color: var(--lost);
      background: var(--lost-bg);
      border-color: var(--lost-border);
    }
    .theme-btn {
      height: 26px;
      padding: 0 8px;
      border-radius: 5px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--ink-2);
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .theme-btn:hover { background: var(--well-hover); color: var(--ink); }
    .ledger {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
    .ledger.has-rail {
      grid-template-columns: 204px minmax(0, 1fr);
    }
    @media (max-width: 680px) {
      .ledger.has-rail { grid-template-columns: 1fr; }
      .rail { border-right: 0 !important; border-bottom: 1px solid var(--border); }
    }
    .rail {
      background: var(--rail);
      border-right: 1px solid var(--border);
      padding: 12px 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .rail-head {
      padding: 0 8px 6px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink-3);
      display: flex;
      justify-content: space-between;
    }
    .rail-item {
      width: 100%;
      border: 1px solid transparent;
      border-radius: 6px;
      background: transparent;
      color: var(--ink-2);
      text-align: left;
      padding: 8px;
      cursor: pointer;
      font-family: inherit;
      display: flex;
      align-items: flex-start;
      gap: 8px;
    }
    .rail-item:hover { background: var(--well); color: var(--ink); }
    .rail-item.active {
      background: var(--surface);
      border-color: var(--border-strong);
      color: var(--ink);
      box-shadow: inset 3px 0 0 var(--ac-bar);
    }
    .rail-idx {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--ink-3);
    }
    .rail-item.active .rail-idx { color: var(--ac); }
    .rail-col { min-width: 0; flex: 1; }
    .rail-file {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .rail-sub {
      font-size: 10.5px;
      color: var(--ink-3);
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .main {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .main-head {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }
    .big-idx {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 22px;
      font-weight: 700;
      line-height: 1;
      font-variant-numeric: tabular-nums;
      color: var(--ac);
      padding-top: 2px;
      flex-shrink: 0;
    }
    .head-col { min-width: 0; flex: 1; }
    .badge-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 8px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      background: var(--ac-bg);
      color: var(--ac);
      border: 1px solid var(--ac-border);
    }
    .rule-tag {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 4px;
      color: var(--ink-2);
      background: var(--well);
      border: 1px solid var(--border);
    }
    .title {
      font-size: 16px;
      font-weight: 700;
      color: var(--ink);
      line-height: 1.4;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .body {
      padding: 16px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .message {
      font-size: 12.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: var(--ink-2);
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--well);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 10px 12px;
      margin: 0;
    }
    .hint-box {
      padding: 10px 12px;
      border-radius: 6px;
      background: var(--well);
      border: 1px solid var(--border);
      font-size: 12.5px;
      line-height: 1.5;
      color: var(--ink-2);
      display: flex;
      align-items: flex-start;
      gap: 8px;
    }
    .hint-tag {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 2px 6px;
      border-radius: 4px;
      color: var(--ac);
      background: var(--ac-bg);
      border: 1px solid var(--ac-border);
      flex-shrink: 0;
      margin-top: 1px;
    }
    .section-label {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-3);
      margin-bottom: 6px;
    }
    .codeframe {
      background: var(--code-bg);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      overflow: hidden;
      font-family: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .codeframe-file {
      width: 100%;
      border: 0;
      border-bottom: 1px solid var(--border);
      background: var(--rail);
      padding: 8px 12px;
      font-family: inherit;
      font-size: 12px;
      color: var(--ink-2);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      text-align: left;
    }
    .codeframe-file:hover { background: var(--well-hover); color: var(--ink); }
    .cf-loc { color: var(--ac); font-weight: 700; }
    .cf-open {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 11px;
      font-weight: 600;
      color: var(--ink);
      flex-shrink: 0;
    }
    .codeframe-lines {
      padding: 8px 0;
      font-size: 12.5px;
      line-height: 1.65;
      overflow-x: auto;
    }
    .code-line {
      display: flex;
      padding: 0 12px;
      white-space: pre;
    }
    .code-line.hl {
      background: var(--ac-line);
      border-left: 3px solid var(--ac-bar);
      padding-left: 9px;
    }
    .line-num {
      width: 44px;
      flex-shrink: 0;
      color: var(--gutter);
      user-select: none;
      text-align: right;
      padding-right: 12px;
      font-variant-numeric: tabular-nums;
    }
    .code-line.hl .line-num {
      color: var(--ac);
      font-weight: 700;
    }
    .caret-line {
      color: var(--ac);
      font-weight: 700;
    }
    .tok-kw { color: var(--tk-kw); font-weight: 600; }
    .tok-str { color: var(--tk-str); }
    .tok-num { color: var(--tk-num); }
    .tok-cmt { color: var(--tk-cmt); font-style: italic; }
    .tok-fn { color: var(--tk-fn); }
    .tok-ty { color: var(--tk-ty); }
    .tok-tag { color: var(--tk-tag); }
    .tok-attr { color: var(--tk-attr); }
    .tok-op { color: var(--tk-op); }
    .tok-punc { color: var(--tk-punc); }
    .tok-pl { color: var(--tk-pl); }
    .frames {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-family: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .frame {
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 6px;
      background: var(--rail);
      border: 1px solid var(--border);
      font-size: 12px;
      font-family: inherit;
      text-align: left;
      cursor: pointer;
    }
    .frame:hover { background: var(--well-hover); }
    .frame.app {
      border-color: var(--border-strong);
      border-left: 3px solid var(--ac-bar);
      background: var(--code-bg);
    }
    .frame-fn { color: var(--ink-2); font-weight: 600; }
    .frame.app .frame-fn { color: var(--ink); font-weight: 700; }
    .frame-loc { color: var(--ink-3); }
    .frame.app .frame-loc { color: var(--ac); font-weight: 600; }
    .frame-gen { color: var(--ink-3); font-size: 11px; width: 100%; }
    details.vendor summary {
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      color: var(--ink-2);
      padding: 6px 2px;
      user-select: none;
    }
    .cmdbar {
      padding: 10px 20px;
      border-top: 1px solid var(--border);
      background: var(--rail);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
    }
    .cmd-hint {
      font-size: 11.5px;
      color: var(--ink-2);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .kbd {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 4px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--ink);
    }
    .actions {
      display: flex;
      gap: 8px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    .btn {
      appearance: none;
      height: 32px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--ink);
      border-radius: 6px;
      padding: 0 12px;
      font-size: 12px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn:hover { background: var(--well-hover); }
    .btn-ai {
      border-color: var(--primary);
      background: var(--primary);
      color: var(--primary-fg);
      font-weight: 700;
    }
    .btn-ai:hover { background: var(--primary-hover); border-color: var(--primary-hover); }
    .btn-ai.copied {
      border-color: #16a34a;
      background: #006425;
      color: #fffbf9;
    }
  \`;
  shadow.appendChild(style);

  const backdrop = document.createElement('div');
  shadow.appendChild(backdrop);

  const buildClientAgentPrompt = () => {
    if (payload.agentPrompt && typeof payload.agentPrompt === 'string') return payload.agentPrompt;
    const out = [
      'Fix this BakeNative ' + (payload.kind || 'runtime') + ' error (' + (payload.target || 'web') + '):',
      '',
      '**Error:** \`' + (payload.title || payload.message || 'Error') + '\`',
    ];
    if (payload.codeFrame && Array.isArray(payload.codeFrame.lines) && payload.codeFrame.lines.length) {
      const cf = payload.codeFrame;
      out.push('**Location:** \`' + cf.file + ':' + cf.line + ':' + cf.column + '\`', '', '\`\`\`tsx', '// ' + cf.file + ':' + cf.line + ':' + cf.column);
      for (const row of cf.lines) out.push((row.highlight ? '> ' : '  ') + row.line + ' | ' + row.text);
      out.push('\`\`\`');
    }
    if ((payload.frames || []).length) {
      out.push('', '**Stack trace (source-mapped):**');
      for (const f of payload.frames.slice(0, 12)) {
        out.push('- \`' + (f.functionName || '<anonymous>') + '\` at \`' + f.file + ':' + f.line + ':' + f.column + '\`' + (f.isApp ? ' *(app)*' : ''));
      }
    }
    out.push('', 'Please identify the root cause in the app source file above and fix it.');
    return out.join('\\n');
  };

  function render() {
    const active = items[selectedIndex] || items[0];
    const singleItem = items.length === 1;
    const activeCodeFrame = active.codeFrame || (singleItem ? payload.codeFrame : null);
    const activeRuleText = active.ruleId || (singleItem ? payload.ruleId : undefined);
    const info = categoryInfo(active.category || (singleItem ? payload.category : undefined), payload.kind);
    backdrop.className = 'backdrop theme-' + overlayTheme + ' ' + info.mode;
    backdrop.textContent = '';

    activeOverlayState = {
      openActiveFile: () => {
        if (activeCodeFrame && activeCodeFrame.file) openInEditor(activeCodeFrame.file, activeCodeFrame.line, activeCodeFrame.column);
        else if (active.file) openInEditor(active.file, active.line, active.column);
      },
    };

    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.tabIndex = -1;

    // Top Swiss status bar
    const topbar = document.createElement('div');
    topbar.className = 'topbar';
    const brand = document.createElement('span');
    brand.className = 'brand';
    const sq = document.createElement('span');
    sq.className = 'brand-sq';
    brand.append(sq, document.createTextNode('BakeNative Dev Diagnostics'));
    const topRight = document.createElement('span');
    topRight.className = 'topbar-right';
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = [payload.target || 'web', payload.build ? 'build #' + payload.build : ''].filter(Boolean).join(' · ');
    const stateChip = document.createElement('span');
    paintStateChip(stateChip);
    activeOverlayState.paintStateChip = () => paintStateChip(stateChip);
    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = 'theme-btn';
    themeBtn.setAttribute('aria-label', overlayTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    themeBtn.textContent = overlayTheme === 'dark' ? 'Light' : 'Dark';
    themeBtn.onclick = () => {
      overlayTheme = overlayTheme === 'dark' ? 'light' : 'dark';
      render();
    };
    topRight.append(meta, stateChip, themeBtn);
    topbar.append(brand, topRight);
    modal.appendChild(topbar);

    const ledger = document.createElement('div');
    ledger.className = items.length > 1 ? 'ledger has-rail' : 'ledger';

    // Left diagnostic index rail (when 2+ diagnostics exist)
    if (items.length > 1) {
      const rail = document.createElement('aside');
      rail.className = 'rail';
      rail.setAttribute('aria-label', 'Diagnostics list');
      const rHead = document.createElement('div');
      rHead.className = 'rail-head';
      const rLabel = document.createElement('span');
      rLabel.textContent = 'Diagnostics';
      const rCount = document.createElement('span');
      rCount.textContent = String(items.length);
      rHead.append(rLabel, rCount);
      rail.appendChild(rHead);

      items.forEach((it, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rail-item' + (idx === selectedIndex ? ' active' : '');
        if (idx === selectedIndex) btn.setAttribute('aria-current', 'true');
        btn.onclick = () => {
          selectedIndex = idx;
          render();
        };
        const idxEl = document.createElement('span');
        idxEl.className = 'rail-idx';
        idxEl.textContent = String(idx + 1).padStart(2, '0');
        const col = document.createElement('div');
        col.className = 'rail-col';
        const fEl = document.createElement('div');
        fEl.className = 'rail-file';
        fEl.textContent = (it.file || it.ruleId || 'error').split('/').pop();
        const sEl = document.createElement('div');
        sEl.className = 'rail-sub';
        sEl.textContent = it.line ? 'Line ' + it.line + (it.ruleId ? ' · ' + it.ruleId : '') : (it.ruleId || it.title || '');
        col.append(fEl, sEl);
        btn.append(idxEl, col);
        rail.appendChild(btn);
      });
      ledger.appendChild(rail);
    }

    // Main diagnostic canvas
    const main = document.createElement('div');
    main.className = 'main';

    const head = document.createElement('div');
    head.className = 'main-head';
    if (items.length > 1) {
      const bigIdx = document.createElement('div');
      bigIdx.className = 'big-idx';
      bigIdx.textContent = String(selectedIndex + 1).padStart(2, '0');
      head.appendChild(bigIdx);
    }
    const headCol = document.createElement('div');
    headCol.className = 'head-col';
    const badgeRow = document.createElement('div');
    badgeRow.className = 'badge-row';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = info.label;
    badgeRow.appendChild(badge);
    if (activeRuleText) {
      const ruleEl = document.createElement('span');
      ruleEl.className = 'rule-tag';
      ruleEl.textContent = activeRuleText;
      badgeRow.appendChild(ruleEl);
    }
    headCol.appendChild(badgeRow);
    const titleEl = document.createElement('div');
    titleEl.className = 'title';
    titleEl.textContent = active.title || (singleItem ? payload.title : '') || 'Unexpected error';
    headCol.appendChild(titleEl);
    head.appendChild(headCol);
    main.appendChild(head);

    const body = document.createElement('div');
    body.className = 'body';

    const msgText = String((singleItem ? active.message || payload.message : active.message) || '');
    const redundantMsg = msgText && (msgText === titleEl.textContent || titleEl.textContent.endsWith(': ' + msgText));
    if (msgText && !redundantMsg) {
      const msgEl = document.createElement('pre');
      msgEl.className = 'message';
      msgEl.textContent = msgText;
      body.appendChild(msgEl);
    }

    // Shiki-highlighted code frame
    const cf = activeCodeFrame;
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      const cfBox = document.createElement('div');
      cfBox.className = 'codeframe';
      const cfFile = document.createElement('button');
      cfFile.type = 'button';
      cfFile.className = 'codeframe-file';
      cfFile.onclick = () => openInEditor(cf.file, cf.line, cf.column);
      const cfLeft = document.createElement('span');
      const cfLoc = document.createElement('span');
      cfLoc.className = 'cf-loc';
      cfLoc.textContent = ':' + cf.line + ':' + cf.column;
      cfLeft.append(document.createTextNode(cf.file), cfLoc);
      const cfOpen = document.createElement('span');
      cfOpen.className = 'cf-open';
      cfOpen.textContent = 'Open in Editor ↗';
      cfFile.append(cfLeft, cfOpen);
      cfBox.appendChild(cfFile);

      const cfLines = document.createElement('div');
      cfLines.className = 'codeframe-lines';
      const indent = sharedIndent(cf.lines);
      for (const row of cf.lines) {
        const lineDiv = document.createElement('div');
        lineDiv.className = row.highlight ? 'code-line hl' : 'code-line';
        const numSpan = document.createElement('span');
        numSpan.className = 'line-num';
        numSpan.textContent = String(row.line);
        lineDiv.appendChild(numSpan);
        const codeSpan = document.createElement('span');
        let skip = indent;
        if (Array.isArray(row.tokens) && row.tokens.length) {
          for (const tok of row.tokens) {
            let v = tok && tok.v ? String(tok.v) : '';
            if (skip > 0) {
              const cut = Math.min(skip, v.length);
              v = v.slice(cut);
              skip -= cut;
            }
            if (!v) continue;
            const s = document.createElement('span');
            s.className = 'tok-' + (tok.t || 'pl');
            s.textContent = v;
            codeSpan.appendChild(s);
          }
        } else {
          codeSpan.textContent = String(row.text || '').slice(indent);
        }
        lineDiv.appendChild(codeSpan);
        cfLines.appendChild(lineDiv);
        if (row.highlight && cf.column > 0) {
          const caretDiv = document.createElement('div');
          caretDiv.className = 'code-line hl caret-line';
          const padSpan = document.createElement('span');
          padSpan.className = 'line-num';
          padSpan.textContent = '';
          const caretSpan = document.createElement('span');
          caretSpan.textContent = caretPrefix(String(row.text || ''), indent, cf.column) + '^';
          caretDiv.append(padSpan, caretSpan);
          cfLines.appendChild(caretDiv);
        }
      }
      cfBox.appendChild(cfLines);
      body.appendChild(cfBox);
    }

    // Optional Hint block (only rendered when compiler / fail-closed checker supplied one)
    const hintText = active.hint || (items.length === 1 ? payload.hint : undefined);
    if (hintText) {
      const hintBox = document.createElement('div');
      hintBox.className = 'hint-box';
      const hTag = document.createElement('span');
      hTag.className = 'hint-tag';
      hTag.textContent = 'Hint';
      const hMsg = document.createElement('span');
      hMsg.textContent = hintText;
      hintBox.append(hTag, hMsg);
      body.appendChild(hintBox);
    }

    // Source-mapped stack trace
    const allFrames = Array.isArray(payload.frames) ? payload.frames : [];
    if (allFrames.length && (payload.kind !== 'build' || items.length === 1)) {
      const stWrap = document.createElement('div');
      const stLabel = document.createElement('div');
      stLabel.className = 'section-label';
      stLabel.textContent = 'Call Stack (Source-Mapped)';
      stWrap.appendChild(stLabel);

      const renderFrame = (f) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = f.isApp ? 'frame app' : 'frame';
        el.onclick = () => openInEditor(f.file, f.line, f.column);
        const fn = document.createElement('span');
        fn.className = 'frame-fn';
        fn.textContent = f.functionName || '<anonymous>';
        const loc = document.createElement('span');
        loc.className = 'frame-loc';
        loc.textContent = f.file + ':' + f.line + ':' + f.column;
        el.append(fn, loc);
        if (f.symbolicated && f.generatedFile) {
          const gen = document.createElement('div');
          gen.className = 'frame-gen';
          gen.textContent = 'mapped from ' + f.generatedFile + ':' + f.generatedLine + ':' + f.generatedColumn;
          el.appendChild(gen);
        }
        return el;
      };

      const appFrames = allFrames.filter((f) => f.isApp);
      const otherFrames = allFrames.filter((f) => !f.isApp);
      const list = document.createElement('div');
      list.className = 'frames';
      for (const f of appFrames.length ? appFrames : allFrames) {
        list.appendChild(renderFrame(f));
      }
      stWrap.appendChild(list);

      if (appFrames.length && otherFrames.length) {
        const details = document.createElement('details');
        details.className = 'vendor';
        const summary = document.createElement('summary');
        summary.textContent = 'Show ' + otherFrames.length + ' internal / dependency frame' + (otherFrames.length === 1 ? '' : 's');
        details.appendChild(summary);
        const inner = document.createElement('div');
        inner.className = 'frames';
        for (const f of otherFrames) inner.appendChild(renderFrame(f));
        details.appendChild(inner);
        stWrap.appendChild(details);
      }
      body.appendChild(stWrap);
    }

    main.appendChild(body);

    // Bottom command bar
    const cmdbar = document.createElement('div');
    cmdbar.className = 'cmdbar';
    const cmdHint = document.createElement('div');
    cmdHint.className = 'cmd-hint';
    const tip = document.createElement('span');
    tip.textContent = 'Save a fix to auto-clear';
    const kE = document.createElement('span');
    kE.className = 'kbd';
    kE.textContent = 'E';
    const kR = document.createElement('span');
    kR.className = 'kbd';
    kR.textContent = 'R';
    cmdHint.append(tip, kE, document.createTextNode('Editor'), kR, document.createTextNode('Reload'));

    const actions = document.createElement('div');
    actions.className = 'actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-ai';
    copyBtn.textContent = 'Copy for AI';
    copyBtn.onclick = () => {
      const text = buildClientAgentPrompt();
      const markCopied = () => {
        copyBtn.textContent = 'Copied for AI ✓';
        copyBtn.classList.add('copied');
        setTimeout(() => {
          copyBtn.textContent = 'Copy for AI';
          copyBtn.classList.remove('copied');
        }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(markCopied).catch(() => {});
      } else {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          markCopied();
        } catch {}
      }
    };
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'btn';
    reloadBtn.textContent = 'Reload';
    reloadBtn.onclick = () => location.reload();
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn';
    dismissBtn.textContent = 'Dismiss (Esc)';
    dismissBtn.onclick = () => hideErrorOverlay();
    actions.append(copyBtn, reloadBtn, dismissBtn);
    cmdbar.append(cmdHint, actions);
    main.appendChild(cmdbar);

    ledger.appendChild(main);
    modal.appendChild(ledger);
    backdrop.appendChild(modal);
  }

  render();
  return host;
}

function hideErrorOverlay() {
  activeOverlayState = null;
  overlayKind = null;
  if (appRootObserver) {
    appRootObserver.disconnect();
    appRootObserver = null;
  }
  if (pendingMountListener) {
    removeEventListener('DOMContentLoaded', pendingMountListener);
    pendingMountListener = null;
  }
  for (const el of document.querySelectorAll(OVERLAY_TAG + ', vite-error-overlay')) el.remove();
  if (previousFocusedEl && typeof previousFocusedEl.focus === 'function') {
    try { previousFocusedEl.focus(); } catch {}
  }
  previousFocusedEl = null;
}

function closeErrorOverlayOn(event) {
  if (overlayKind && OVERLAY_CLOSED_BY[event].includes(overlayKind)) hideErrorOverlay();
}

function showErrorOverlay(payload, closesAs) {
  hideErrorOverlay();
  const kind = closesAs || payload.kind;
  overlayKind = OVERLAY_CLOSED_BY.script.includes(kind) ? kind : 'runtime';
  const mount = () => {
    pendingMountListener = null;
    previousFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const host = buildOverlayElement(payload);
    (document.body || document.documentElement).appendChild(host);
    // The app can mount or unmount behind an open overlay (the page loads under a build error).
    const appRoot = document.getElementById(APP_ROOT_ID);
    if (appRoot && typeof MutationObserver === 'function') {
      appRootObserver = new MutationObserver(() => activeOverlayState && activeOverlayState.paintStateChip());
      appRootObserver.observe(appRoot, { childList: true });
    }
    const modalEl = host.shadowRoot && host.shadowRoot.querySelector('.modal');
    if (modalEl && typeof modalEl.focus === 'function') {
      try { modalEl.focus(); } catch {}
    }
  };
  if (document.body) mount();
  else {
    pendingMountListener = mount;
    addEventListener('DOMContentLoaded', mount, { once: true });
  }
}

window.__bakeErrorOverlay = { show: showErrorOverlay, hide: hideErrorOverlay };

addEventListener('keydown', (ev) => {
  if (!document.querySelector(OVERLAY_TAG)) return;
  if (ev.isComposing || ev.repeat) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    hideErrorOverlay();
    return;
  }
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const originTarget = (typeof ev.composedPath === 'function' && ev.composedPath()[0]) || ev.target;
  const tag = originTarget && originTarget.tagName ? String(originTarget.tagName).toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || (originTarget && originTarget.isContentEditable)) return;
  if (ev.key === 'r' || ev.key === 'R') {
    ev.preventDefault();
    ev.stopPropagation();
    location.reload();
  } else if ((ev.key === 'e' || ev.key === 'E') && activeOverlayState) {
    ev.preventDefault();
    ev.stopPropagation();
    activeOverlayState.openActiveFile();
  }
});

async function symbolicateAndShow(kind, errorLike, closesAs) {
  const err = errorLike instanceof Error ? errorLike : null;
  const message = err ? err.message : String(errorLike ?? 'Unknown error');
  const name = err ? err.name : 'Error';
  const stack = err ? err.stack : '';
  try {
    const res = await fetch('/__bake/symbolicate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, name, message, stack, build }),
    });
    if (res.ok) {
      showErrorOverlay(await res.json(), closesAs);
      return;
    }
  } catch {}
  showErrorOverlay({ kind, title: name + ': ' + message, message, target: 'web', build, frames: [], codeFrame: null }, closesAs);
}

addEventListener('error', (event) => {
  const err = event.error || new Error(event.message || 'Runtime error');
  if (!err.stack && event.filename) {
    err.stack = 'at ' + event.filename + ':' + (event.lineno || 1) + ':' + (event.colno || 1);
  }
  void symbolicateAndShow('runtime', err);
});

addEventListener('unhandledrejection', (event) => {
  void symbolicateAndShow('unhandledRejection', event.reason);
});

${opts.webDevPreamble?.trim() ? `// ---- BakePlugin dev preambles ----\n${opts.webDevPreamble}\n` : ''}
// ---- BakeNative Web HMR + Shown Reporting ----
const page = Date.now().toString(36) + Math.random().toString(36).slice(2);
const frames = (then) => requestAnimationFrame(() => requestAnimationFrame(then));
const report = (hmr) => {
  const root = document.getElementById(APP_ROOT_ID) || document.body;
  fetch('/__bake/shown', {
    method: 'POST',
    body: JSON.stringify({ build, text: root.textContent.slice(0, 4000), hmr, page }),
  });
};
if (document.readyState === 'complete') frames(() => report(false));
else addEventListener('load', () => frames(() => report(false)));

if (import.meta.hot) {
  let applied = 0;
  let released = null;
  let timer;
  const settle = () => {
    if (!released || applied < released.updates) return;
    clearTimeout(timer);
    timer = setTimeout(
      () =>
        frames(() => {
          if (!released) return;
          released = null;
          report(true);
        }),
      40,
    );
  };
  import.meta.hot.on('bake:build', (data) => {
    build = data.build;
    applied = 0;
    released = null;
    clearTimeout(timer);
    closeErrorOverlayOn('build');
  });
  import.meta.hot.on('bake:error', (payload) => {
    showErrorOverlay(payload);
  });
  import.meta.hot.on('vite:error', (data) => {
    const err = data?.err;
    if (err) {
      const error = Object.assign(new Error(err.message || 'HMR Error'), { stack: err.stack || '' });
      void symbolicateAndShow('hmr', error, SERVER_ERROR_CLOSES_AS);
    }
  });
  // An app a render error unmounted renders again once new JavaScript ran (dev-render-again.ts),
  // through the generated web entry's \`__bakeRenderApp\`.
  const renderAgainAfterUpdate = ${renderAgainAfterUpdate.toString()};
  let crashed = false;
  addEventListener('error', () => {
    crashed = true;
  });
  addEventListener('unhandledrejection', () => {
    crashed = true;
  });
  const renderAgain = () => {
    const action = renderAgainAfterUpdate({
      root: document.getElementById(APP_ROOT_ID),
      crashedSinceUpdate: crashed,
      canRender: typeof window.__bakeRenderApp === 'function',
    });
    if (action === 'reload') location.reload();
    else if (action === 'render') {
      try {
        window.__bakeRenderApp();
      } catch (e) {
        crashed = true;
        void symbolicateAndShow('runtime', e);
      }
    }
  };
  import.meta.hot.on('vite:afterUpdate', (data) => {
    if (data?.updates?.some(hotUpdateRunsScript)) {
      closeErrorOverlayOn('script');
      if (crashed) {
        crashed = false;
        setTimeout(() => frames(renderAgain), 40);
      }
    }
    applied++;
    settle();
  });
  import.meta.hot.on('bake:released', (data) => {
    if (data.reload || data.build !== build) return;
    released = data;
    settle();
  });
  // Generic CDP binding bridge over Vite HMR custom events
  window.__bakeDevEmitBinding = (name, payload) => {
    import.meta.hot.send('bake:cdp-binding', { name: String(name), payload: String(payload) });
  };
  import.meta.hot.on('bake:cdp-eval', (req) => {
    try {
      const value = (0, eval)(req.expression);
      const t = typeof value;
      let safeValue;
      let description;
      if (value === null || t === 'boolean' || t === 'string') {
        safeValue = value;
        description = String(value);
      } else if (t === 'number') {
        safeValue = Number.isFinite(value) ? value : undefined;
        description = String(value);
      } else if (t === 'undefined') {
        safeValue = undefined;
        description = 'undefined';
      } else if (t === 'bigint') {
        safeValue = undefined;
        description = String(value) + 'n';
      } else if (t === 'object') {
        try {
          safeValue = JSON.parse(JSON.stringify(value));
          description = Array.isArray(value) ? 'Array(' + value.length + ')' : (value.constructor?.name || 'Object');
        } catch {
          safeValue = undefined;
          description = Object.prototype.toString.call(value);
        }
      } else {
        safeValue = undefined;
        description = String(value);
      }
      import.meta.hot.send('bake:cdp-eval-result', {
        id: req.id,
        ok: true,
        type: t,
        value: safeValue,
        description,
      });
    } catch (e) {
      import.meta.hot.send('bake:cdp-eval-result', {
        id: req.id,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : '',
      });
    }
  });
  import.meta.hot.send('bake:page', { build });
}
`;
}
