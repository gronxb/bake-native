// Generates the browser dev client module (`bake:dev-client`) served by `bake dev --target web`:
//   1. React Fast Refresh hook injection (when renderer is React)
//   2. HMR settle & `/__bake/shown` reporting
//   3. Shadow-DOM error overlay (`<bake-error-overlay>`) for syntax, fail-closed,
//      build, HMR, runtime, and unhandled rejection errors (all dynamic text via textContent — no HTML injection)
//   4. Optional dev-only runtime preambles contributed by `BakePlugin.configureDevTools()`.
import { appUnmountedFrom, WEB_APP_ROOT_ID } from './dev-overlay-app-state.ts';
import { hotUpdateRunsScript, overlayDismissalTable, SERVER_ERROR_CLOSES_AS } from './dev-overlay-dismissal.ts';
import { keepOnTop } from './dev-overlay-top-layer.ts';
import { renderAgainAfterUpdate } from './dev-render-again.ts';
import { SYNTAX_COLORS_DARK, SYNTAX_COLORS_LIGHT, syntaxCssVars } from './devtools/syntax-highlight.ts';

export interface WebDevClientOptions {
  react: boolean;
  reactRefreshUrl: string;
  devtoolsWsPath?: string;
  webDevPreamble?: string;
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

  return `${refreshPreamble}// ---- BakeNative error overlay (<bake-error-overlay>) ----
const OVERLAY_TAG = 'bake-error-overlay';
let build = window.__bakeBuild;
let overlayTheme = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
let activeOverlayState = null;
// The kind of error the overlay shows, and the kinds each passing round closes (see dev-overlay-dismissal.ts).
let overlayKind = null;
const OVERLAY_CLOSED_BY = ${JSON.stringify(overlayDismissalTable())};
const SERVER_ERROR_CLOSES_AS = ${JSON.stringify(SERVER_ERROR_CLOSES_AS)};
const hotUpdateRunsScript = ${hotUpdateRunsScript.toString()};
const keepOnTop = ${keepOnTop.toString()};
// Whether the app is still on the page behind the overlay (see dev-overlay-app-state.ts).
const APP_ROOT_ID = ${JSON.stringify(WEB_APP_ROOT_ID)};
const appUnmountedFrom = ${appUnmountedFrom.toString()};
let pendingMountListener = null;
let previousFocusedEl = null;
let appRootObserver = null;

function paintStateChip(chip) {
  const unmounted = appUnmountedFrom(document.getElementById(APP_ROOT_ID));
  chip.className = unmounted ? 'state-chip lost' : 'state-chip';
  chip.textContent = unmounted ? 'App unmounted' : 'App state kept';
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
  if (key === 'syntax') return { label: 'Syntax error', mode: 'mode-error' };
  if (key === 'failClosed') return { label: 'Fail-closed check', mode: 'mode-warn' };
  if (key === 'build') return { label: 'Build error', mode: 'mode-error' };
  if (key === 'hmr') return { label: 'Hot update error', mode: 'mode-error' };
  if (key === 'unhandledRejection') return { label: 'Unhandled rejection', mode: 'mode-error' };
  return { label: 'Runtime error', mode: 'mode-error' };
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
      padding: 8vh 16px 24px;
      overflow-y: auto;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
    }
    .backdrop.theme-dark {
      --backdrop: rgba(0, 0, 0, 0.62);
      --surface: #161616;
      --code-bg: #0e0e0e;
      --hover: rgba(255, 255, 255, 0.06);
      --border: rgba(255, 255, 255, 0.09);
      --ink: #ededed;
      --ink-2: #a3a3a3;
      --ink-3: #737373;
      --gutter: #525252;
      --lost: #f87171;
      --shadow: 0 24px 80px rgba(0, 0, 0, 0.5);
      --focus: #8ab4f8;
      ${darkTokens}
    }
    .backdrop.theme-light {
      --backdrop: rgba(0, 0, 0, 0.3);
      --surface: #ffffff;
      --code-bg: #f5f5f5;
      --hover: rgba(0, 0, 0, 0.05);
      --border: rgba(0, 0, 0, 0.09);
      --ink: #171717;
      --ink-2: #525252;
      --ink-3: #737373;
      --gutter: #a3a3a3;
      --lost: #b91c1c;
      --shadow: 0 24px 64px rgba(0, 0, 0, 0.16);
      --focus: #2563eb;
      ${lightTokens}
    }
    .mode-error.theme-dark { --ac: #ff6369; --ac-line: rgba(255, 99, 105, 0.12); }
    .mode-error.theme-light { --ac: #d4232c; --ac-line: rgba(212, 35, 44, 0.08); }
    .mode-warn.theme-dark { --ac: #f5b14c; --ac-line: rgba(245, 177, 76, 0.12); }
    .mode-warn.theme-light { --ac: #a35c00; --ac-line: rgba(163, 92, 0, 0.08); }
    * { box-sizing: border-box; }
    button {
      font: inherit;
      color: inherit;
      background: none;
      border: 0;
      padding: 0;
      margin: 0;
      cursor: pointer;
      text-align: left;
    }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .modal {
      width: min(860px, 100%);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      box-shadow: var(--shadow);
      outline: none;
    }
    .head { padding: 22px 24px 0; }
    .kicker {
      display: flex;
      align-items: baseline;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 13px;
      color: var(--ink-3);
    }
    .kind { color: var(--ac); font-weight: 600; }
    .state-chip { margin-left: auto; }
    .state-chip.lost { color: var(--lost); }
    .title {
      margin-top: 8px;
      font-size: 20px;
      line-height: 1.4;
      font-weight: 600;
      color: var(--ink);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .message {
      margin: 8px 0 0;
      font-size: 13px;
      line-height: 1.6;
      color: var(--ink-2);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .tabs { display: flex; gap: 4px; padding: 16px 20px 0; overflow-x: auto; }
    .tab {
      padding: 5px 8px;
      border-radius: 6px;
      font-size: 12px;
      color: var(--ink-3);
      white-space: nowrap;
    }
    .tab:hover, .tab.active { color: var(--ink); background: var(--hover); }
    .body { padding: 20px 24px 24px; display: flex; flex-direction: column; gap: 20px; }
    .file { font-size: 12.5px; color: var(--ink-2); }
    .file:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
    .code {
      margin-top: 8px;
      padding: 12px 0;
      background: var(--code-bg);
      border-radius: 8px;
      font-size: 13px;
      line-height: 1.6;
      overflow-x: auto;
    }
    .code-line { display: flex; padding-right: 16px; white-space: pre; min-width: max-content; }
    .code-line.hl { background: var(--ac-line); }
    .line-num {
      width: 52px;
      flex-shrink: 0;
      padding-right: 16px;
      text-align: right;
      color: var(--gutter);
      user-select: none;
      font-variant-numeric: tabular-nums;
    }
    .code-line.hl .line-num { color: var(--ac); }
    .caret-line { color: var(--ac); }
    .tok-kw { color: var(--tk-kw); }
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
    .hint { margin: 0; font-size: 14px; line-height: 1.55; color: var(--ink-2); }
    .hint strong { color: var(--ink); font-weight: 600; }
    .section-label { font-size: 13px; font-weight: 600; color: var(--ink-2); margin-bottom: 4px; }
    .frames { display: flex; flex-direction: column; }
    .frame {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 2px 12px;
      width: calc(100% + 16px);
      margin: 0 -8px;
      padding: 5px 8px;
      border-radius: 6px;
      font-size: 12.5px;
    }
    .frame:hover { background: var(--hover); }
    .frame-fn { color: var(--ink-2); }
    .frame.app .frame-fn { color: var(--ink); }
    .frame-loc { color: var(--ink-3); }
    .frame-gen { width: 100%; color: var(--ink-3); font-size: 11.5px; }
    details.vendor summary {
      cursor: pointer;
      list-style: none;
      padding: 6px 0 2px;
      font-size: 12.5px;
      color: var(--ink-3);
      user-select: none;
    }
    details.vendor summary::-webkit-details-marker { display: none; }
    details.vendor summary:hover { color: var(--ink); }
    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px 12px;
      padding: 10px 12px 10px 24px;
      border-top: 1px solid var(--border);
    }
    .foot-note { font-size: 12.5px; color: var(--ink-3); }
    .actions { display: flex; gap: 2px; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 10px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 500;
      color: var(--ink-2);
    }
    .btn:hover { background: var(--hover); color: var(--ink); }
    .kbd { font-size: 11px; color: var(--ink-3); }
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

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const button = (className, label, onClick) => {
    const node = el('button', className, label);
    node.type = 'button';
    node.onclick = onClick;
    return node;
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

    const modal = el('div', 'modal');
    modal.tabIndex = -1;

    // What went wrong, in one line, then the error itself as the largest text on screen.
    const head = el('div', 'head');
    const kicker = el('div', 'kicker');
    kicker.appendChild(el('span', 'kind', info.label));
    if (activeRuleText) kicker.appendChild(el('span', 'mono', activeRuleText));
    const stateChip = el('span');
    paintStateChip(stateChip);
    activeOverlayState.paintStateChip = () => paintStateChip(stateChip);
    kicker.appendChild(stateChip);
    head.appendChild(kicker);
    const titleEl = el('div', 'title', active.title || (singleItem ? payload.title : '') || 'Unexpected error');
    head.appendChild(titleEl);
    const msgText = String((singleItem ? active.message || payload.message : active.message) || '');
    const redundantMsg = msgText && (msgText === titleEl.textContent || titleEl.textContent.endsWith(': ' + msgText));
    if (msgText && !redundantMsg) head.appendChild(el('pre', 'message mono', msgText));
    modal.appendChild(head);

    if (items.length > 1) {
      const tabs = el('div', 'tabs');
      tabs.setAttribute('aria-label', 'Errors');
      items.forEach((it, idx) => {
        const where = (it.file || it.ruleId || 'error').split('/').pop() + (it.line ? ':' + it.line : '');
        const tab = button('tab mono' + (idx === selectedIndex ? ' active' : ''), where, () => {
          selectedIndex = idx;
          render();
        });
        if (idx === selectedIndex) tab.setAttribute('aria-current', 'true');
        tabs.appendChild(tab);
      });
      modal.appendChild(tabs);
    }

    const body = el('div', 'body');

    const cf = activeCodeFrame;
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      const source = el('div');
      const file = button('file mono', cf.file + ':' + cf.line + ':' + cf.column, () => openInEditor(cf.file, cf.line, cf.column));
      file.title = 'Open in editor (E)';
      source.appendChild(file);
      const code = el('div', 'code mono');
      const indent = sharedIndent(cf.lines);
      for (const row of cf.lines) {
        const lineDiv = el('div', row.highlight ? 'code-line hl' : 'code-line');
        lineDiv.appendChild(el('span', 'line-num', String(row.line)));
        const codeSpan = el('span');
        let skip = indent;
        if (Array.isArray(row.tokens) && row.tokens.length) {
          for (const tok of row.tokens) {
            let v = tok && tok.v ? String(tok.v) : '';
            if (skip > 0) {
              const cut = Math.min(skip, v.length);
              v = v.slice(cut);
              skip -= cut;
            }
            if (v) codeSpan.appendChild(el('span', 'tok-' + (tok.t || 'pl'), v));
          }
        } else {
          codeSpan.textContent = String(row.text || '').slice(indent);
        }
        lineDiv.appendChild(codeSpan);
        code.appendChild(lineDiv);
        if (row.highlight && cf.column > 0) {
          const caretDiv = el('div', 'code-line caret-line');
          caretDiv.append(el('span', 'line-num', ''), el('span', '', caretPrefix(String(row.text || ''), indent, cf.column) + '^'));
          code.appendChild(caretDiv);
        }
      }
      source.appendChild(code);
      body.appendChild(source);
    }

    // Only when the compiler or a fail-closed check supplied one.
    const hintText = active.hint || (items.length === 1 ? payload.hint : undefined);
    if (hintText) {
      const hint = el('p', 'hint');
      hint.append(el('strong', '', 'Hint: '), document.createTextNode(hintText));
      body.appendChild(hint);
    }

    const allFrames = Array.isArray(payload.frames) ? payload.frames : [];
    if (allFrames.length && (payload.kind !== 'build' || items.length === 1)) {
      const stWrap = el('div');
      stWrap.appendChild(el('div', 'section-label', 'Stack'));

      const renderFrame = (f) => {
        const frame = button(f.isApp ? 'frame mono app' : 'frame mono', undefined, () => openInEditor(f.file, f.line, f.column));
        frame.append(el('span', 'frame-fn', f.functionName || '<anonymous>'), el('span', 'frame-loc', f.file + ':' + f.line + ':' + f.column));
        if (f.symbolicated && f.generatedFile) {
          frame.appendChild(el('div', 'frame-gen', 'mapped from ' + f.generatedFile + ':' + f.generatedLine + ':' + f.generatedColumn));
        }
        return frame;
      };

      const appFrames = allFrames.filter((f) => f.isApp);
      const otherFrames = allFrames.filter((f) => !f.isApp);
      const list = el('div', 'frames');
      for (const f of appFrames.length ? appFrames : allFrames) list.appendChild(renderFrame(f));
      stWrap.appendChild(list);

      if (appFrames.length && otherFrames.length) {
        const details = el('details', 'vendor');
        details.appendChild(el('summary', '', 'Show ' + otherFrames.length + ' internal frame' + (otherFrames.length === 1 ? '' : 's')));
        const inner = el('div', 'frames');
        for (const f of otherFrames) inner.appendChild(renderFrame(f));
        details.appendChild(inner);
        stWrap.appendChild(details);
      }
      body.appendChild(stWrap);
    }

    modal.appendChild(body);

    const foot = el('div', 'foot');
    foot.appendChild(el('span', 'foot-note', 'Save a fix and this closes.'));
    const actions = el('div', 'actions');
    const copyBtn = button('btn', 'Copy error', () => {
      const text = buildClientAgentPrompt();
      const markCopied = () => {
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = 'Copy error';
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
    });
    copyBtn.title = 'Copies the error, code and stack as Markdown for a coding agent';
    const reloadBtn = button('btn', 'Reload', () => location.reload());
    reloadBtn.appendChild(el('span', 'kbd mono', 'R'));
    const dismissBtn = button('btn', 'Dismiss', () => hideErrorOverlay());
    dismissBtn.appendChild(el('span', 'kbd mono', 'Esc'));
    actions.append(copyBtn, reloadBtn, dismissBtn);
    foot.appendChild(actions);
    modal.appendChild(foot);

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
    keepOnTop(host);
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
const report = (build, hmr) => {
  const root = document.getElementById(APP_ROOT_ID) || document.body;
  fetch('/__bake/shown', {
    method: 'POST',
    body: JSON.stringify({ build, text: root.textContent.slice(0, 4000), hmr, page }),
  });
};
// Top-level await (for example, an Intl polyfill) can defer the entry past window.load.
const loadedBuild = build;
const reportInitial = () => frames(() => report(loadedBuild, false));
const loaded = () => typeof window.__bakeRenderApp === 'function'
  ? reportInitial() : addEventListener('bake:render', reportInitial, { once: true });
if (document.readyState === 'complete') loaded();
else addEventListener('load', loaded, { once: true });

if (import.meta.hot) {
  let applied = 0;
  let released = null;
  let timer;
  const settle = () => {
    if (!released || applied < released.updates) return;
    clearTimeout(timer);
    // A newer build can come while the frames of this one are pending. They cannot report it: it is not drawn yet.
    const round = released;
    timer = setTimeout(
      () =>
        frames(() => {
          if (released !== round) return;
          released = null;
          report(round.build, true);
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
