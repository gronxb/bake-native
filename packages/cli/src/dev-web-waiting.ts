// Self-contained initial waiting / cold-start build-error HTML page for `bake dev --target web`.
// Renders the same StyleSeed Swiss Diagnostic Ledger (with Shiki-highlighted code frames,
// optional Hint, Open in Editor, Copy for AI, and auto-reload on fix) before Vite boots.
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
  if (cat === 'syntax') return { label: 'SYNTAX ERROR', accentClass: 'mode-syntax' };
  if (cat === 'failClosed') return { label: 'FAIL-CLOSED', accentClass: 'mode-failclosed' };
  if (cat === 'hmr') return { label: 'HMR ERROR', accentClass: 'mode-runtime' };
  if (cat === 'unhandledRejection') return { label: 'UNHANDLED REJECTION', accentClass: 'mode-runtime' };
  if (cat === 'runtime') return { label: 'RUNTIME ERROR', accentClass: 'mode-runtime' };
  return { label: 'BUILD ERROR', accentClass: 'mode-syntax' };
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
<html lang="en" data-styleseed-recipe="developer-platform">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BakeNative dev</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #faf5f2; color: #0f0a09;
  }
  @media (prefers-color-scheme: dark) { body { background: #0e0d0d; color: #f7f3f1; } }
  .pill {
    display: inline-flex; align-items: center; gap: 10px;
    padding: 10px 16px; border-radius: 8px; font-size: 13px; font-weight: 600;
    border: 1px solid rgba(189, 52, 0, 0.35);
  }
  .sq { width: 10px; height: 10px; border-radius: 2px; background: #ef4c16; }
</style>
${pollScript}
</head>
<body><div class="pill"><span class="sq"></span><span>Building BakeNative app…</span></div></body>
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
<html lang="en" data-styleseed-recipe="developer-platform">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(label)} · BakeNative dev</title>
<style>
  :root {
    color-scheme: light dark;
    --canvas: #f3ece8; --rail: #faf5f2; --surface: #fffcfb; --code-bg: #ffffff;
    --well: #f7f1ee; --well-hover: #efe5e0; --border: #ded2cc; --border-strong: #c9b6b0;
    --ink: #0f0a09; --ink-2: #564e4b; --ink-3: #7a706c; --gutter: #948984;
    --primary: #bd3400; --primary-hover: #e44100; --primary-fg: #fffbf9;
    --ok: #006425; --ok-bg: #ebf7ef; --ok-border: #b5dfc4;
    --ac: #bd3400; --ac-bar: #ef4c16; --ac-bg: #fff0eb; --ac-line: #fde7df; --ac-border: #f2b9a5;
    ${tokenCss(SYNTAX_COLORS_LIGHT)}
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #0e0d0d; --rail: #151413; --surface: #1a1817; --code-bg: #11100f;
      --well: #23201e; --well-hover: #2d2927; --border: #2c2826; --border-strong: #3e3835;
      --ink: #f7f3f1; --ink-2: #b8aeaa; --ink-3: #857b77; --gutter: #665d59;
      --ok: #4ade80; --ok-bg: rgba(74, 222, 128, 0.10); --ok-border: rgba(74, 222, 128, 0.28);
      --ac: #ff7b54; --ac-bar: #ef4c16; --ac-bg: rgba(239, 76, 22, 0.16); --ac-line: rgba(239, 76, 22, 0.14); --ac-border: rgba(255, 103, 60, 0.36);
      ${tokenCss(SYNTAX_COLORS_DARK)}
    }
  }
  .mode-failclosed { --ac: #8a4c00; --ac-bar: #e68200; --ac-bg: #fff4e2; --ac-line: #fdecd0; --ac-border: #ebc585; }
  @media (prefers-color-scheme: dark) {
    .mode-failclosed { --ac: #ffb44c; --ac-bar: #e68200; --ac-bg: rgba(230, 130, 0, 0.16); --ac-line: rgba(230, 130, 0, 0.14); --ac-border: rgba(255, 166, 87, 0.36); }
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--canvas); color: var(--ink); padding: 24px 16px;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    display: flex; justify-content: center;
  }
  .frame {
    width: min(920px, 100%); background: var(--surface);
    border: 1px solid var(--border-strong); border-top: 3px solid var(--ac-bar);
    border-radius: 10px; overflow: hidden;
  }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 10px 16px; background: var(--rail); border-bottom: 1px solid var(--border);
    font-size: 12px; font-weight: 700;
  }
  .brand { display: inline-flex; align-items: center; gap: 8px; }
  .sq { width: 10px; height: 10px; border-radius: 2px; background: var(--ac-bar); }
  .meta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--ink-2); font-weight: 500; }
  .grid { display: grid; grid-template-columns: ${items.length > 1 ? '200px minmax(0, 1fr)' : 'minmax(0, 1fr)'}; }
  @media (max-width: 680px) { .grid { grid-template-columns: 1fr; } .rail { border-right: 0 !important; border-bottom: 1px solid var(--border); } }
  .rail { background: var(--rail); border-right: 1px solid var(--border); padding: 12px 8px; display: flex; flex-direction: column; gap: 4px; }
  .rail-item {
    border: 1px solid transparent; background: transparent; color: var(--ink-2); text-align: left;
    padding: 8px; border-radius: 6px; cursor: pointer; font-family: inherit; display: flex; gap: 8px;
  }
  .rail-item.active { background: var(--surface); border-color: var(--border-strong); color: var(--ink); box-shadow: inset 3px 0 0 var(--ac-bar); }
  .rail-idx { font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; color: var(--ac); }
  .rail-file { font-family: ui-monospace, monospace; font-size: 11.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rail-sub { font-size: 11px; color: var(--ink-3); }
  .main { padding: 16px 20px; display: flex; flex-direction: column; gap: 14px; }
  .badges { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .badge {
    font-size: 11px; font-weight: 700; letter-spacing: 0.04em; padding: 2px 8px; border-radius: 4px;
    color: var(--ac); background: var(--ac-bg); border: 1px solid var(--ac-border);
  }
  .rule {
    font-family: ui-monospace, monospace; font-size: 11px; padding: 2px 7px; border-radius: 4px;
    color: var(--ink-2); background: var(--well); border: 1px solid var(--border);
  }
  .title { font-size: 16px; font-weight: 700; line-height: 1.4; white-space: pre-wrap; word-break: break-word; }
  .codebox { border: 1px solid var(--border-strong); border-radius: 8px; background: var(--code-bg); overflow: hidden; }
  .codebar {
    width: 100%; border: 0; border-bottom: 1px solid var(--border); background: var(--rail);
    padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px;
    font-family: ui-monospace, monospace; font-size: 11.5px; color: var(--ink-2); cursor: pointer; text-align: left;
  }
  .codebar:hover { background: var(--well-hover); color: var(--ink); }
  .loc { color: var(--ac); font-weight: 700; }
  .lines { padding: 8px 0; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.65; }
  .line { display: flex; padding: 0 12px; white-space: pre; }
  .line.hl { background: var(--ac-line); border-left: 3px solid var(--ac-bar); padding-left: 9px; }
  .lnum { width: 42px; flex-shrink: 0; text-align: right; padding-right: 12px; color: var(--gutter); user-select: none; font-variant-numeric: tabular-nums; }
  .line.hl .lnum { color: var(--ac); font-weight: 700; }
  .caret { color: var(--ac); font-weight: 700; }
  .tok-kw { color: var(--tk-kw); font-weight: 600; } .tok-str { color: var(--tk-str); }
  .tok-num { color: var(--tk-num); } .tok-cmt { color: var(--tk-cmt); font-style: italic; }
  .tok-fn { color: var(--tk-fn); } .tok-ty { color: var(--tk-type, var(--tk-ty)); }
  .tok-tag { color: var(--tk-tag); } .tok-attr { color: var(--tk-attr); }
  .tok-op { color: var(--tk-op); } .tok-punc { color: var(--tk-punc); } .tok-pl { color: var(--tk-pl); }
  .hint {
    padding: 10px 12px; border-radius: 8px; background: var(--well); border: 1px solid var(--border);
    font-size: 12.5px; line-height: 1.5; color: var(--ink-2); display: flex; gap: 8px; align-items: flex-start;
  }
  .hint-tag { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 2px 6px; border-radius: 4px; background: var(--ac-bg); color: var(--ac); border: 1px solid var(--ac-border); flex-shrink: 0; }
  .raw { font-family: ui-monospace, monospace; font-size: 12px; white-space: pre-wrap; padding: 12px; background: var(--well); border-radius: 8px; border: 1px solid var(--border); color: var(--ink-2); }
  .foot {
    padding: 10px 20px; border-top: 1px solid var(--border); background: var(--rail);
    display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    font-size: 12px; color: var(--ink-2);
  }
  .btns { display: flex; gap: 8px; }
  .btn {
    height: 32px; padding: 0 12px; border-radius: 6px; font-size: 12px; font-weight: 600;
    border: 1px solid var(--border-strong); background: var(--surface); color: var(--ink); cursor: pointer;
  }
  .btn-primary { background: var(--primary); border-color: var(--primary); color: var(--primary-fg); }
  .btn-primary:hover { background: var(--primary-hover); }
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

  function render() {
    root.textContent = '';
    var active = items[selected] || items[0];
    document.body.className = active.category === 'failClosed' ? 'mode-failclosed' : 'mode-syntax';
    var topbar = document.createElement('div');
    topbar.className = 'topbar';
    var brand = document.createElement('span');
    brand.className = 'brand';
    var sq = document.createElement('span');
    sq.className = 'sq';
    brand.append(sq, document.createTextNode('BakeNative Dev Diagnostics'));
    var meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = 'web · waiting for first clean build';
    topbar.append(brand, meta);
    root.appendChild(topbar);

    var grid = document.createElement('div');
    grid.className = 'grid';

    if (items.length > 1) {
      var rail = document.createElement('div');
      rail.className = 'rail';
      items.forEach(function (it, idx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rail-item' + (idx === selected ? ' active' : '');
        btn.onclick = function () { selected = idx; render(); };
        var num = document.createElement('span');
        num.className = 'rail-idx';
        num.textContent = String(idx + 1).padStart(2, '0');
        var col = document.createElement('div');
        col.style.minWidth = '0';
        var f = document.createElement('div');
        f.className = 'rail-file';
        f.textContent = (it.file || 'build').split('/').pop();
        var sub = document.createElement('div');
        sub.className = 'rail-sub';
        sub.textContent = it.line ? 'Line ' + it.line : (it.ruleId || 'error');
        col.append(f, sub);
        btn.append(num, col);
        rail.appendChild(btn);
      });
      grid.appendChild(rail);
    }

    var main = document.createElement('div');
    main.className = 'main';
    var badges = document.createElement('div');
    badges.className = 'badges';
    var b = document.createElement('span');
    b.className = 'badge';
    b.textContent = active.category === 'syntax' ? 'SYNTAX ERROR' : active.category === 'failClosed' ? 'FAIL-CLOSED' : 'BUILD ERROR';
    badges.appendChild(b);
    if (active.ruleId) {
      var r = document.createElement('span');
      r.className = 'rule';
      r.textContent = active.ruleId;
      badges.appendChild(r);
    }
    main.appendChild(badges);

    var title = document.createElement('div');
    title.className = 'title';
    title.textContent = active.title || (items.length === 1 ? payload.title : '') || 'Build failed';
    main.appendChild(title);

    var activeMsg = String(active.message || '');
    var redundantMsg = activeMsg && (activeMsg === title.textContent || title.textContent.endsWith(': ' + activeMsg));
    if (activeMsg && !redundantMsg) {
      var raw = document.createElement('pre');
      raw.className = 'raw';
      raw.textContent = activeMsg;
      main.appendChild(raw);
    }

    var cf = active.codeFrame;
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      var box = document.createElement('div');
      box.className = 'codebox';
      var bar = document.createElement('button');
      bar.type = 'button';
      bar.className = 'codebar';
      bar.onclick = function () { openEditor(cf.file, cf.line, cf.column); };
      var left = document.createElement('span');
      var loc = document.createElement('span');
      loc.className = 'loc';
      loc.textContent = ':' + cf.line + ':' + cf.column;
      left.append(document.createTextNode(cf.file), loc);
      var act = document.createElement('span');
      act.textContent = 'Open in Editor ↗';
      bar.append(left, act);
      box.appendChild(bar);

      var linesEl = document.createElement('div');
      linesEl.className = 'lines';
      var indent = sharedIndent(cf.lines);
      cf.lines.forEach(function (row) {
        var rowEl = document.createElement('div');
        rowEl.className = row.highlight ? 'line hl' : 'line';
        var num = document.createElement('span');
        num.className = 'lnum';
        num.textContent = String(row.line);
        var code = document.createElement('span');
        var skip = indent;
        if (Array.isArray(row.tokens) && row.tokens.length) {
          row.tokens.forEach(function (tok) {
            var v = tok.v || '';
            if (skip > 0) {
              var cut = Math.min(skip, v.length);
              v = v.slice(cut);
              skip -= cut;
            }
            if (!v) return;
            var s = document.createElement('span');
            s.className = 'tok-' + (tok.t || 'pl');
            s.textContent = v;
            code.appendChild(s);
          });
        } else {
          code.textContent = (row.text || '').slice(indent);
        }
        rowEl.append(num, code);
        linesEl.appendChild(rowEl);
        if (row.highlight && cf.column > 0) {
          var cr = document.createElement('div');
          cr.className = 'line hl caret';
          var p = document.createElement('span');
          p.className = 'lnum';
          var cs = document.createElement('span');
          cs.textContent = caretPrefix(row.text || '', indent, cf.column) + '^';
          cr.append(p, cs);
          linesEl.appendChild(cr);
        }
      });
      box.appendChild(linesEl);
      main.appendChild(box);
    }

    if (active.hint) {
      var h = document.createElement('div');
      h.className = 'hint';
      var ht = document.createElement('span');
      ht.className = 'hint-tag';
      ht.textContent = 'Hint';
      var hm = document.createElement('span');
      hm.textContent = active.hint;
      h.append(ht, hm);
      main.appendChild(h);
    }

    grid.appendChild(main);
    root.appendChild(grid);

    var foot = document.createElement('div');
    foot.className = 'foot';
    var status = document.createElement('span');
    status.textContent = 'Save a fix to automatically load the app.';
    var btns = document.createElement('div');
    btns.className = 'btns';
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn btn-primary';
    copy.textContent = 'Copy for AI';
    copy.onclick = function () {
      var text = payload.agentPrompt || payload.message || '';
      var done = function () {
        copy.textContent = 'Copied for AI ✓';
        setTimeout(function () { copy.textContent = 'Copy for AI'; }, 2000);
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
    var rel = document.createElement('button');
    rel.type = 'button';
    rel.className = 'btn';
    rel.textContent = 'Reload';
    rel.onclick = function () { location.reload(); };
    btns.append(copy, rel);
    foot.append(status, btns);
    root.appendChild(foot);
  }

  render();
})();
</script>
</body>
</html>`;
}
