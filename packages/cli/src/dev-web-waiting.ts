// Self-contained initial waiting / cold-start build-error HTML page for `bake dev --target web`.
// Renders the same error layout as the in-page overlay (highlighted code frame, optional hint,
// open in editor, Copy error, and auto-reload on fix) before Vite boots.
import type { DevErrorPayload } from './dev-symbolicate.ts';
import { SYNTAX_COLORS_DARK, SYNTAX_COLORS_LIGHT } from './devtools/syntax-highlight.ts';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function categoryMeta(payload: DevErrorPayload): { label: string; accentClass: string } {
  const cat = payload.category ?? payload.kind;
  if (cat === 'syntax') return { label: 'Syntax error', accentClass: '' };
  if (cat === 'failClosed') return { label: 'Fail-closed check', accentClass: 'mode-warn' };
  if (cat === 'hmr') return { label: 'Hot update error', accentClass: '' };
  if (cat === 'unhandledRejection') return { label: 'Unhandled rejection', accentClass: '' };
  if (cat === 'runtime') return { label: 'Runtime error', accentClass: '' };
  return { label: 'Build error', accentClass: '' };
}

/** Render the waiting or cold-start error HTML document for `bake dev --target web`. */
export function renderWebWaitingPage(
  failurePayload: DevErrorPayload | null,
  fallbackLines: readonly string[],
  failureSeq = 0,
): string {
  const pollScript = `<script>
(function () {
  var lastFailure = ${Number(failureSeq) || 0};
  setInterval(async function () {
    try {
      var data = await (await fetch('/__bake/build', { cache: 'no-store' })).json();
      if (data.build > 0 || (typeof data.failureSeq === 'number' && data.failureSeq !== lastFailure)) {
        location.reload();
      }
    } catch (_) {}
  }, 300);
})();
</script>`;

  if (!failurePayload && !fallbackLines.length) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BakeNative dev</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #fafafa; color: #737373; font-size: 13px;
  }
  @media (prefers-color-scheme: dark) { body { background: #0a0a0a; color: #a3a3a3; } }
</style>
${pollScript}
</head>
<body><div>Building BakeNative app…</div></body>
</html>`;
  }

  const payload: DevErrorPayload = failurePayload ?? {
    kind: 'build',
    category: 'build',
    title: fallbackLines[0] || 'Build failed',
    message: fallbackLines.join('\n'),
    target: 'web',
    timestamp: Date.now(),
    frames: [],
    codeFrame: null,
  };

  const { label, accentClass } = categoryMeta(payload);
  const items = payload.items?.length
    ? payload.items
    : [
        {
          category: payload.category ?? payload.kind,
          ruleId: payload.ruleId,
          title: payload.title,
          message: payload.message,
          hint: payload.hint,
          file: payload.codeFrame?.file,
          line: payload.codeFrame?.line,
          column: payload.codeFrame?.column,
          codeFrame: payload.codeFrame,
        },
      ];

  const tokenCss = (palette: Record<string, string>) =>
    Object.entries(palette)
      .map(([k, v]) => `--tk-${k}: ${v};`)
      .join(' ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(label)} · BakeNative dev</title>
<style>
  :root {
    color-scheme: light dark;
    --canvas: #fafafa; --surface: #ffffff; --code-bg: #f5f5f5; --hover: rgba(0, 0, 0, 0.05);
    --border: rgba(0, 0, 0, 0.09); --ink: #171717; --ink-2: #525252; --ink-3: #737373; --gutter: #a3a3a3;
    --ac: #d4232c; --ac-line: rgba(212, 35, 44, 0.08);
    ${tokenCss(SYNTAX_COLORS_LIGHT)}
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #0a0a0a; --surface: #161616; --code-bg: #0e0e0e; --hover: rgba(255, 255, 255, 0.06);
      --border: rgba(255, 255, 255, 0.09); --ink: #ededed; --ink-2: #a3a3a3; --ink-3: #737373; --gutter: #525252;
      --ac: #ff6369; --ac-line: rgba(255, 99, 105, 0.12);
      ${tokenCss(SYNTAX_COLORS_DARK)}
    }
  }
  .mode-warn { --ac: #a35c00; --ac-line: rgba(163, 92, 0, 0.08); }
  @media (prefers-color-scheme: dark) {
    .mode-warn { --ac: #f5b14c; --ac-line: rgba(245, 177, 76, 0.12); }
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--canvas); color: var(--ink); padding: 8vh 16px 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased; display: flex; justify-content: center;
  }
  button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; text-align: left; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .frame { width: min(860px, 100%); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; }
  .head { padding: 22px 24px 0; }
  .kicker { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; font-size: 13px; color: var(--ink-3); }
  .kind { color: var(--ac); font-weight: 600; }
  .title { margin-top: 8px; font-size: 20px; font-weight: 600; line-height: 1.4; white-space: pre-wrap; word-break: break-word; }
  .raw { margin-top: 8px; font-size: 13px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; color: var(--ink-2); }
  .tabs { display: flex; gap: 4px; padding: 16px 20px 0; overflow-x: auto; }
  .tab { padding: 5px 8px; border-radius: 6px; font-size: 12px; color: var(--ink-3); white-space: nowrap; }
  .tab:hover, .tab.active { color: var(--ink); background: var(--hover); }
  .main { padding: 20px 24px 24px; display: flex; flex-direction: column; gap: 20px; }
  .file { font-size: 12.5px; color: var(--ink-2); }
  .file:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
  .lines { margin-top: 8px; padding: 12px 0; background: var(--code-bg); border-radius: 8px; overflow-x: auto; font-size: 13px; line-height: 1.6; }
  .line { display: flex; padding-right: 16px; white-space: pre; min-width: max-content; }
  .line.hl { background: var(--ac-line); }
  .lnum { width: 52px; flex-shrink: 0; text-align: right; padding-right: 16px; color: var(--gutter); user-select: none; font-variant-numeric: tabular-nums; }
  .line.hl .lnum { color: var(--ac); }
  .caret { color: var(--ac); }
  .tok-kw { color: var(--tk-kw); } .tok-str { color: var(--tk-str); }
  .tok-num { color: var(--tk-num); } .tok-cmt { color: var(--tk-cmt); font-style: italic; }
  .tok-fn { color: var(--tk-fn); } .tok-ty { color: var(--tk-ty); }
  .tok-tag { color: var(--tk-tag); } .tok-attr { color: var(--tk-attr); }
  .tok-op { color: var(--tk-op); } .tok-punc { color: var(--tk-punc); } .tok-pl { color: var(--tk-pl); }
  .hint { font-size: 14px; line-height: 1.55; color: var(--ink-2); }
  .hint strong { color: var(--ink); font-weight: 600; }
  .foot {
    display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap;
    padding: 10px 12px 10px 24px; border-top: 1px solid var(--border); font-size: 12.5px; color: var(--ink-3);
  }
  .btns { display: flex; gap: 2px; }
  .btn { height: 30px; padding: 0 10px; border-radius: 6px; font-size: 13px; font-weight: 500; color: var(--ink-2); }
  .btn:hover { background: var(--hover); color: var(--ink); }
</style>
${pollScript}
</head>
<body class="${accentClass}">
<div class="frame" id="root"></div>
<script>
(function () {
  var payload = ${safeJsonForScript(payload)};
  var items = ${safeJsonForScript(items)};
  var selected = 0;
  var root = document.getElementById('root');

  function openEditor(file, line, column) {
    fetch('/__bake/open-editor', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ file: file, line: line || 1, column: column || 1 })
    }).catch(function () {});
  }

  function sharedIndent(lines) {
    var min = Infinity;
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].text || '';
      if (!t.trim()) continue;
      var m = /^[ \\t]*/.exec(t);
      var len = m ? m[0].length : 0;
      if (len < min) min = len;
    }
    return min === Infinity ? 0 : min;
  }

  function caretPrefix(rawLine, indent, column) {
    var end = Math.max(indent, (column || 1) - 1);
    var out = '';
    for (var i = indent; i < end; i++) {
      out += rawLine && rawLine.charAt(i) === '\\t' ? '\\t' : ' ';
    }
    return out;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function render() {
    root.textContent = '';
    var active = items[selected] || items[0];
    document.body.className = active.category === 'failClosed' ? 'mode-warn' : '';

    var head = el('div', 'head');
    var kicker = el('div', 'kicker');
    kicker.appendChild(el('span', 'kind', active.category === 'syntax' ? 'Syntax error' : active.category === 'failClosed' ? 'Fail-closed check' : 'Build error'));
    if (active.ruleId) kicker.appendChild(el('span', 'mono', active.ruleId));
    head.appendChild(kicker);
    var title = el('div', 'title', active.title || (items.length === 1 ? payload.title : '') || 'Build failed');
    head.appendChild(title);
    var activeMsg = String(active.message || '');
    var redundantMsg = activeMsg && (activeMsg === title.textContent || title.textContent.endsWith(': ' + activeMsg));
    if (activeMsg && !redundantMsg) head.appendChild(el('pre', 'raw mono', activeMsg));
    root.appendChild(head);

    if (items.length > 1) {
      var tabs = el('div', 'tabs');
      items.forEach(function (it, idx) {
        var tab = el('button', 'tab mono' + (idx === selected ? ' active' : ''), (it.file || it.ruleId || 'build').split('/').pop() + (it.line ? ':' + it.line : ''));
        tab.type = 'button';
        tab.onclick = function () { selected = idx; render(); };
        tabs.appendChild(tab);
      });
      root.appendChild(tabs);
    }

    var main = el('div', 'main');
    var cf = active.codeFrame;
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      var source = el('div');
      var file = el('button', 'file mono', cf.file + ':' + cf.line + ':' + cf.column);
      file.type = 'button';
      file.title = 'Open in editor';
      file.onclick = function () { openEditor(cf.file, cf.line, cf.column); };
      source.appendChild(file);

      var linesEl = el('div', 'lines mono');
      var indent = sharedIndent(cf.lines);
      cf.lines.forEach(function (row) {
        var rowEl = el('div', row.highlight ? 'line hl' : 'line');
        var code = el('span');
        var skip = indent;
        if (Array.isArray(row.tokens) && row.tokens.length) {
          row.tokens.forEach(function (tok) {
            var v = tok.v || '';
            if (skip > 0) {
              var cut = Math.min(skip, v.length);
              v = v.slice(cut);
              skip -= cut;
            }
            if (v) code.appendChild(el('span', 'tok-' + (tok.t || 'pl'), v));
          });
        } else {
          code.textContent = (row.text || '').slice(indent);
        }
        rowEl.append(el('span', 'lnum', String(row.line)), code);
        linesEl.appendChild(rowEl);
        if (row.highlight && cf.column > 0) {
          var cr = el('div', 'line caret');
          cr.append(el('span', 'lnum'), el('span', '', caretPrefix(row.text || '', indent, cf.column) + '^'));
          linesEl.appendChild(cr);
        }
      });
      source.appendChild(linesEl);
      main.appendChild(source);
    }

    if (active.hint) {
      var h = el('p', 'hint');
      h.append(el('strong', '', 'Hint: '), document.createTextNode(active.hint));
      main.appendChild(h);
    }
    if (main.childNodes.length) root.appendChild(main);

    var foot = el('div', 'foot');
    var btns = el('div', 'btns');
    var copy = el('button', 'btn', 'Copy error');
    copy.type = 'button';
    copy.title = 'Copies the error and code as Markdown for a coding agent';
    copy.onclick = function () {
      var text = payload.agentPrompt || payload.message || '';
      var done = function () {
        copy.textContent = 'Copied';
        setTimeout(function () { copy.textContent = 'Copy error'; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {});
      } else {
        try {
          var ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          done();
        } catch (_) {}
      }
    };
    var rel = el('button', 'btn', 'Reload');
    rel.type = 'button';
    rel.onclick = function () { location.reload(); };
    btns.append(copy, rel);
    foot.append(el('span', '', 'Save a fix and the app loads.'), btns);
    root.appendChild(foot);
  }

  render();
})();
</script>
</body>
</html>`;
}
