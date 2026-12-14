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
      background: rgba(9, 9, 11, 0.84);
      backdrop-filter: blur(6px);
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: 32px 16px;
      overflow-y: auto;
      box-sizing: border-box;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #f4f4f5;
    }
    .modal {
      width: min(880px, 100%);
      background: #141417;
      border: 1px solid #3f1d24;
      border-top: 4px solid #ef4444;
      border-radius: 12px;
      box-shadow: 0 24px 72px rgba(0, 0, 0, 0.65);
      overflow: hidden;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px;
      background: #1c1316;
      border-bottom: 1px solid #2e1d22;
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
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      background: #ef4444;
      color: #ffffff;
    }
    .meta {
      font-size: 12px;
      color: #a1a1aa;
    }
    .actions {
      display: flex;
      gap: 8px;
      flex-shrink: 0;
    }
    .btn {
      appearance: none;
      border: 1px solid #3f3f46;
      background: #27272a;
      color: #f4f4f5;
      border-radius: 6px;
      padding: 6px 11px;
      font-size: 12px;
      font-family: inherit;
      cursor: pointer;
    }
    .btn:hover { background: #3f3f46; }
    .btn-primary {
      border-color: #ef4444;
      background: #dc2626;
      color: #ffffff;
    }
    .btn-primary:hover { background: #b91c1c; }
    .body {
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .title {
      font-size: 16px;
      font-weight: 700;
      color: #fca5a5;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .message {
      font-size: 13px;
      color: #e4e4e7;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      background: #18181b;
      border: 1px solid #27272a;
      border-radius: 8px;
      padding: 12px 14px;
      margin: 0;
    }
    .section-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #a1a1aa;
      margin-bottom: 8px;
    }
    .codeframe {
      background: #0d0d10;
      border: 1px solid #27272a;
      border-radius: 8px;
      overflow-x: auto;
    }
    .codeframe-file {
      padding: 8px 12px;
      font-size: 12px;
      color: #f87171;
      border-bottom: 1px solid #27272a;
      background: #18181b;
    }
    .codeframe-lines {
      padding: 8px 0;
      font-size: 12.5px;
      line-height: 1.55;
    }
    .code-line {
      display: flex;
      padding: 0 12px;
      white-space: pre;
    }
    .code-line.hl {
      background: rgba(239, 68, 68, 0.18);
      color: #ffffff;
    }
    .line-num {
      width: 44px;
      flex-shrink: 0;
      color: #71717a;
      user-select: none;
      text-align: right;
      padding-right: 12px;
    }
    .code-line.hl .line-num {
      color: #f87171;
      font-weight: 700;
    }
    .caret-line {
      color: #ef4444;
      font-weight: 700;
    }
    .frames {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .frame {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 6px;
      background: #18181b;
      border: 1px solid #27272a;
      font-size: 12.5px;
    }
    .frame.app {
      border-left: 3px solid #ef4444;
      background: #1c191b;
    }
    .frame-fn { color: #f4f4f5; font-weight: 600; }
    .frame-loc { color: #93c5fd; }
    .frame-gen { color: #71717a; font-size: 11px; width: 100%; }
    details.vendor summary {
      cursor: pointer;
      font-size: 12px;
      color: #a1a1aa;
      padding: 6px 2px;
      user-select: none;
    }
    .footer {
      padding: 12px 20px;
      border-top: 1px solid #27272a;
      background: #111114;
      font-size: 12px;
      color: #71717a;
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
  header.appendChild(badgeRow);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const copyBtn = document.createElement('button');
  copyBtn.className = 'btn';
  copyBtn.textContent = 'Copy';
  copyBtn.onclick = () => {
    const lines = [payload.title || payload.message];
    for (const f of payload.frames || []) {
      lines.push('  at ' + (f.functionName || '<anonymous>') + ' (' + f.file + ':' + f.line + ':' + f.column + ')');
    }
    navigator.clipboard?.writeText(lines.join('\\n')).then(() => {
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1200);
    }).catch(() => {});
  };
  const reloadBtn = document.createElement('button');
  reloadBtn.className = 'btn btn-primary';
  reloadBtn.textContent = 'Reload';
  reloadBtn.onclick = () => location.reload();
  const dismissBtn = document.createElement('button');
  dismissBtn.className = 'btn';
  dismissBtn.textContent = 'Dismiss (Esc)';
  dismissBtn.onclick = () => hideErrorOverlay();
  actions.append(copyBtn, reloadBtn, dismissBtn);
  header.appendChild(actions);
  modal.appendChild(header);

  // Body
  const body = document.createElement('div');
  body.className = 'body';
  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  titleEl.textContent = payload.title || 'Unexpected error';
  body.appendChild(titleEl);

  if (payload.message && payload.message !== payload.title) {
    const msgEl = document.createElement('pre');
    msgEl.className = 'message';
    msgEl.textContent = payload.message;
    body.appendChild(msgEl);
  }

  // Code frame
  if (payload.codeFrame && Array.isArray(payload.codeFrame.lines) && payload.codeFrame.lines.length) {
    const cfWrap = document.createElement('div');
    const cfLabel = document.createElement('div');
    cfLabel.className = 'section-label';
    cfLabel.textContent = 'Source Code';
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
      const textSpan = document.createElement('span');
      textSpan.textContent = row.text;
      lineDiv.append(numSpan, textSpan);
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
