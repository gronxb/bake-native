// Generates the browser dev client module (`bake:dev-client`) served by `bake dev --target web`:
//   1. React Fast Refresh hook injection (when renderer is React)
//   2. HMR settle & `/__bake/shown` reporting
//   3. Shadow-DOM source-mapped Error Modal (`<bake-error-overlay>`) for build, HMR, runtime,
//      and unhandled rejection errors (all text set via textContent — no HTML injection)
//   4. Web Rozenite dispatcher (`__ROZENITE_WEB__` + `__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__`)
//      and CDP bridge channel when `devtoolsUrl` is enabled.

export interface WebDevClientOptions {
  react: boolean;
  reactRefreshUrl: string;
  devtoolsWsPath?: string;
}

export function createWebDevClientSource(opts: WebDevClientOptions): string {
  const refreshPreamble = opts.react
    ? `import { injectIntoGlobalHook } from ${JSON.stringify(opts.reactRefreshUrl)};
injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
`
    : '';

  return `${refreshPreamble}// ---- BakeNative Source-Mapped Error Modal (<bake-error-overlay>) ----
const OVERLAY_TAG = 'bake-error-overlay';

function buildOverlayElement(payload) {
  const host = document.createElement(OVERLAY_TAG);
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  host.setAttribute('aria-label', payload.title || 'BakeNative Error');
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = \`
    :host {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      color: #f4f4f5;
      all: initial;
    }
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      background: rgba(12, 10, 9, 0.88);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: 32px 16px;
      overflow-y: auto;
      box-sizing: border-box;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #fffbf9;
    }
    .modal {
      width: min(880px, 100%);
      background: #141210;
      border: 1px solid #2c2623;
      border-radius: 10px;
      box-shadow: 0 24px 72px rgba(0, 0, 0, 0.65);
      overflow: hidden;
    }
    .header {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 16px 20px;
      background: #1b1715;
      border-bottom: 1px solid #2c2623;
    }
    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .badge-row {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 5px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      background: rgba(239, 76, 22, 0.16);
      color: #ffa288;
      border: 1px solid rgba(239, 76, 22, 0.42);
    }
    .meta {
      font-size: 12px;
      color: #a69b95;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .actions {
      display: flex;
      gap: 8px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    .btn {
      appearance: none;
      border: 1px solid #3a322e;
      background: #25201d;
      color: #f7f3f0;
      border-radius: 6px;
      padding: 7px 12px;
      font-size: 12.5px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
    }
    .btn:hover { background: #312a26; }
    .btn-ai {
      border-color: #ef4c16;
      background: #bd3400;
      color: #fffbf9;
      font-weight: 700;
    }
    .btn-ai:hover { background: #d63d06; }
    .btn-ai.copied {
      border-color: #16a34a;
      background: #006425;
      color: #fffbf9;
    }
    .btn-ghost {
      border-color: #2c2623;
      background: #141210;
      color: #b9ada7;
      font-weight: 500;
    }
    .btn-ghost:hover { background: #1f1b18; color: #fffbf9; }
    .body {
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .title {
      font-size: 17px;
      font-weight: 700;
      color: #fffbf9;
      line-height: 1.4;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .message {
      font-size: 12.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #e7ded9;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      background: #1a1614;
      border: 1px solid #2c2623;
      border-radius: 6px;
      padding: 12px 14px;
      margin: 0;
    }
    .section-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #9b8f89;
      margin-bottom: 8px;
    }
    .codeframe {
      background: #0d0b0a;
      border: 1px solid #27221f;
      border-radius: 6px;
      overflow-x: auto;
      font-family: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .codeframe-file {
      padding: 8px 12px;
      font-size: 12px;
      font-weight: 600;
      color: #ffa288;
      border-bottom: 1px solid #27221f;
      background: #191513;
    }
    .codeframe-lines {
      padding: 8px 0;
      font-size: 12.5px;
      line-height: 1.6;
    }
    .code-line {
      display: flex;
      padding: 0 12px;
      white-space: pre;
    }
    .code-line.hl {
      background: rgba(239, 76, 22, 0.18);
      border-left: 3px solid #ef4c16;
      padding-left: 9px;
      color: #fffbf9;
    }
    .line-num {
      width: 44px;
      flex-shrink: 0;
      color: #7a6f69;
      user-select: none;
      text-align: right;
      padding-right: 12px;
      font-variant-numeric: tabular-nums;
    }
    .code-line.hl .line-num {
      color: #ff8a65;
      font-weight: 700;
    }
    .caret-line {
      color: #ef4c16;
      font-weight: 700;
    }
    .tok-kw { color: #ff8a65; font-weight: 600; }
    .tok-str { color: #98d89e; }
    .tok-num { color: #f5b971; }
    .tok-cmt { color: #8c807a; font-style: italic; }
    .tok-fn { color: #82c6ff; }
    .tok-ty { color: #f2c97d; }
    .tok-tag { color: #ffa288; }
    .tok-attr { color: #d2a8ff; }
    .tok-op { color: #d6c7bf; }
    .tok-punc { color: #9a8d86; }
    .tok-pl { color: #f3ece8; }
    .frames {
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-family: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .frame {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 6px;
      background: #171412;
      border: 1px solid #25201d;
      font-size: 12px;
    }
    .frame.app {
      border: 1px solid #3d2820;
      border-left: 3px solid #ef4c16;
      background: #1f1815;
    }
    .frame-fn { color: #b9ada7; font-weight: 600; }
    .frame.app .frame-fn { color: #fffbf9; font-weight: 700; }
    .frame-loc { color: #8c807a; }
    .frame.app .frame-loc { color: #ffa288; }
    .frame-gen { color: #7a6f69; font-size: 11px; width: 100%; }
    details.vendor summary {
      cursor: pointer;
      font-size: 12px;
      color: #a69b95;
      padding: 6px 2px;
      user-select: none;
    }
    .footer {
      padding: 11px 20px;
      border-top: 1px solid #241f1c;
      background: #100e0d;
      font-size: 11.5px;
      color: #8c807a;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }
  \`;
  shadow.appendChild(style);

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  const modal = document.createElement('div');
  modal.className = 'modal';

  // Header
  const header = document.createElement('div');
  header.className = 'header';
  const headerTop = document.createElement('div');
  headerTop.className = 'header-top';
  const badgeRow = document.createElement('div');
  badgeRow.className = 'badge-row';
  const badge = document.createElement('span');
  badge.className = 'badge';
  const kindLabels = {
    build: 'Build Error',
    hmr: 'HMR Error',
    runtime: 'Runtime Error',
    unhandledRejection: 'Unhandled Rejection',
  };
  badge.textContent = kindLabels[payload.kind] || 'Dev Error';
  badgeRow.appendChild(badge);
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = [payload.target || 'web', payload.build ? 'build #' + payload.build : ''].filter(Boolean).join(' · ');
  badgeRow.appendChild(meta);
  headerTop.appendChild(badgeRow);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const copyBtn = document.createElement('button');
  copyBtn.className = 'btn btn-ai';
  copyBtn.textContent = 'Copy for AI';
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
  reloadBtn.className = 'btn';
  reloadBtn.textContent = 'Reload';
  reloadBtn.onclick = () => location.reload();
  const dismissBtn = document.createElement('button');
  dismissBtn.className = 'btn btn-ghost';
  dismissBtn.textContent = 'Dismiss (Esc)';
  dismissBtn.onclick = () => hideErrorOverlay();
  actions.append(copyBtn, reloadBtn, dismissBtn);
  headerTop.appendChild(actions);
  header.appendChild(headerTop);

  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  titleEl.textContent = payload.title || 'Unexpected error';
  header.appendChild(titleEl);
  modal.appendChild(header);

  // Body
  const body = document.createElement('div');
  body.className = 'body';

  const msgText = payload.message ? String(payload.message) : '';
  const redundantMsg = msgText && (msgText === titleEl.textContent || titleEl.textContent.endsWith(': ' + msgText));
  if (msgText && !redundantMsg) {
    const msgEl = document.createElement('pre');
    msgEl.className = 'message';
    msgEl.textContent = msgText;
    body.appendChild(msgEl);
  }

  // Code frame
  if (payload.codeFrame && Array.isArray(payload.codeFrame.lines) && payload.codeFrame.lines.length) {
    const cfWrap = document.createElement('div');
    const cfLabel = document.createElement('div');
    cfLabel.className = 'section-label';
    cfLabel.textContent = 'Source';
    cfWrap.appendChild(cfLabel);
    const cfBox = document.createElement('div');
    cfBox.className = 'codeframe';
    const cfFile = document.createElement('div');
    cfFile.className = 'codeframe-file';
    cfFile.textContent = payload.codeFrame.file + ':' + payload.codeFrame.line + ':' + payload.codeFrame.column;
    cfBox.appendChild(cfFile);
    const cfLines = document.createElement('div');
    cfLines.className = 'codeframe-lines';
    for (const row of payload.codeFrame.lines) {
      const lineDiv = document.createElement('div');
      lineDiv.className = row.highlight ? 'code-line hl' : 'code-line';
      const numSpan = document.createElement('span');
      numSpan.className = 'line-num';
      numSpan.textContent = (row.highlight ? '> ' : '  ') + String(row.line);
      lineDiv.appendChild(numSpan);
      const codeSpan = document.createElement('span');
      if (Array.isArray(row.tokens) && row.tokens.length) {
        for (const tok of row.tokens) {
          if (!tok || !tok.v) continue;
          const s = document.createElement('span');
          s.className = 'tok-' + (tok.t || 'pl');
          s.textContent = tok.v;
          codeSpan.appendChild(s);
        }
      } else {
        codeSpan.textContent = row.text;
      }
      lineDiv.appendChild(codeSpan);
      cfLines.appendChild(lineDiv);
      if (row.highlight && payload.codeFrame.column > 0) {
        const caretDiv = document.createElement('div');
        caretDiv.className = 'code-line caret-line';
        const padSpan = document.createElement('span');
        padSpan.className = 'line-num';
        padSpan.textContent = '';
        const caretSpan = document.createElement('span');
        caretSpan.textContent = ' '.repeat(Math.max(0, payload.codeFrame.column - 1)) + '^';
        caretDiv.append(padSpan, caretSpan);
        cfLines.appendChild(caretDiv);
      }
    }
    cfBox.appendChild(cfLines);
    cfWrap.appendChild(cfBox);
    body.appendChild(cfWrap);
  }

  // Source-mapped stack trace
  const allFrames = Array.isArray(payload.frames) ? payload.frames : [];
  if (allFrames.length) {
    const stWrap = document.createElement('div');
    const stLabel = document.createElement('div');
    stLabel.className = 'section-label';
    stLabel.textContent = 'Stack Trace (Source-Mapped)';
    stWrap.appendChild(stLabel);

    const renderFrame = (f) => {
      const el = document.createElement('div');
      el.className = f.isApp ? 'frame app' : 'frame';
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

  modal.appendChild(body);
  const footer = document.createElement('div');
  footer.className = 'footer';
  const tip = document.createElement('span');
  tip.textContent = 'Save a fix to automatically dismiss and hot-reload.';
  const hint = document.createElement('span');
  hint.textContent = 'Terminal: [r] reload · [j] Chrome DevTools';
  footer.append(tip, hint);
  modal.appendChild(footer);
  backdrop.appendChild(modal);
  shadow.appendChild(backdrop);
  return host;
}

function hideErrorOverlay() {
  for (const el of document.querySelectorAll(OVERLAY_TAG + ', vite-error-overlay')) el.remove();
}

function showErrorOverlay(payload) {
  hideErrorOverlay();
  const mount = () => {
    (document.body || document.documentElement).appendChild(buildOverlayElement(payload));
  };
  if (document.body) mount();
  else addEventListener('DOMContentLoaded', mount, { once: true });
}

window.__bakeErrorOverlay = { show: showErrorOverlay, hide: hideErrorOverlay };

addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && document.querySelector(OVERLAY_TAG)) {
    hideErrorOverlay();
  }
});

async function symbolicateAndShow(kind, errorLike) {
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
      showErrorOverlay(await res.json());
      return;
    }
  } catch {}
  showErrorOverlay({ kind, title: name + ': ' + message, message, target: 'web', build, frames: [], codeFrame: null });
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

// ---- Rozenite Web Integration (__ROZENITE_WEB__ + Fusebox dispatcher) ----
(function installWebRozenite() {
  if (window.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__) return;
  window.__ROZENITE_WEB__ = true;
  const BINDING_NAME = '__CHROME_DEVTOOLS_FRONTEND_BINDING__';
  class EventScope {
    constructor() { this._l = new Set(); }
    addEventListener(fn) { this._l.add(fn); }
    removeEventListener(fn) { this._l.delete(fn); }
    emit(v) { for (const fn of [...this._l]) try { fn(v); } catch {} }
  }
  class Domain {
    constructor(name) {
      this.name = name;
      this.onMessage = new EventScope();
    }
    sendMessage(message) {
      const serialized = JSON.stringify({ domain: this.name, message });
      const binding = window[BINDING_NAME];
      if (typeof binding === 'function') binding(serialized);
    }
  }
  const domains = new Map();
  const onDomainInitialization = new EventScope();
  window.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ = {
    BINDING_NAME,
    onDomainInitialization,
    initializeDomain(name) {
      let domain = domains.get(name);
      if (!domain) {
        domain = new Domain(name);
        domains.set(name, domain);
      }
      onDomainInitialization.emit(domain);
      return domain;
    },
    sendMessage(name, serialized) {
      const domain = domains.get(name);
      if (!domain) return;
      let parsed = serialized;
      if (typeof serialized === 'string') {
        try { parsed = JSON.parse(serialized); } catch {}
      }
      domain.onMessage.emit(parsed);
    },
  };
})();

// ---- BakeNative Web HMR + Shown Reporting ----
const page = Date.now().toString(36) + Math.random().toString(36).slice(2);
let build = window.__bakeBuild;
const frames = (then) => requestAnimationFrame(() => requestAnimationFrame(then));
const report = (hmr) => {
  const root = document.getElementById('root') || document.body;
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
    hideErrorOverlay();
  });
  import.meta.hot.on('bake:error', (payload) => {
    showErrorOverlay(payload);
  });
  import.meta.hot.on('vite:error', (data) => {
    const err = data?.err;
    if (err) {
      void symbolicateAndShow('hmr', Object.assign(new Error(err.message || 'HMR Error'), { stack: err.stack || '' }));
    }
  });
  import.meta.hot.on('vite:afterUpdate', () => {
    applied++;
    settle();
  });
  import.meta.hot.on('bake:released', (data) => {
    if (data.reload || data.build !== build) return;
    released = data;
    settle();
  });
  // Rozenite / DevTools bridge over Vite HMR custom events
  window.__CHROME_DEVTOOLS_FRONTEND_BINDING__ = (payload) => {
    import.meta.hot.send('bake:cdp-binding', { name: '__CHROME_DEVTOOLS_FRONTEND_BINDING__', payload });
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
