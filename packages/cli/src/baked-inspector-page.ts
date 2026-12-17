// Self-contained localhost Baked Inspector HTML/CSS/JS frontend (zero external dependencies).
// Runs Rust `bake-core.wasm` in the browser when `/api/wasm` is available, with automatic fallback
// to the JS-decoded `/api/report/:id` view when WASM is absent.

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderBakedInspectorHtml(options: { title: string; initialParams: Record<string, string> }): string {
  const safeTitle = escapeHtml(options.title);
  const initialParamsJson = JSON.stringify(options.initialParams).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Bake Inspector — ${safeTitle}</title>
<style>
  :root {
    --bg: #f6f4f1;
    --surface: #ffffff;
    --surface-2: #f1ede8;
    --border: #e5dfd7;
    --text: #1c1917;
    --muted: #675e56;
    --faint: #9a9087;
    --accent: #b4421c;
    --accent-soft: rgba(180, 66, 28, 0.11);
    --sky: #0369a1;
    --sky-soft: rgba(14, 165, 233, 0.13);
    --violet: #6d28d9;
    --violet-soft: rgba(139, 92, 246, 0.13);
    --ok: #15803d;
    --warn: #b45309;
    --err: #b91c1c;
    --grid: rgba(0, 0, 0, 0.045);
  }
  html.dark {
    --bg: #121110;
    --surface: #1b1917;
    --surface-2: #25221f;
    --border: #2f2b27;
    --text: #f5f2ee;
    --muted: #a69d95;
    --faint: #746c64;
    --accent: #ff8956;
    --accent-soft: rgba(255, 137, 86, 0.16);
    --sky: #38bdf8;
    --sky-soft: rgba(56, 189, 248, 0.16);
    --violet: #c4b5fd;
    --violet-soft: rgba(167, 139, 250, 0.16);
    --ok: #4ade80;
    --warn: #fbbf24;
    --err: #f87171;
    --grid: rgba(255, 255, 255, 0.05);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%; overflow: hidden;
    background: var(--bg); color: var(--text);
    font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  code, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .app { display: flex; flex-direction: column; height: 100vh; }

  /* Toolbar */
  .toolbar {
    display: flex; align-items: center; gap: 8px; padding: 8px 12px;
    background: var(--surface); border-bottom: 1px solid var(--border);
    overflow-x: auto; flex-shrink: 0;
  }
  .brand { font-weight: 700; font-size: 13px; color: var(--accent); white-space: nowrap; }
  .sep { width: 1px; height: 20px; background: var(--border); flex-shrink: 0; }
  select, input[type="text"], input[type="number"] {
    height: 30px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--bg); color: var(--text); padding: 0 8px; font-size: 12px;
  }
  select:focus, input:focus { outline: none; border-color: var(--accent); }
  .btn {
    height: 30px; padding: 0 10px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--bg); color: var(--muted); font-size: 12px; font-weight: 500;
    cursor: pointer; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
  }
  .btn:hover { color: var(--text); border-color: var(--faint); }
  .btn.active { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
  .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 600; }
  html.dark .btn.primary { color: #1a1512; }
  .badge {
    font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px;
    background: var(--accent-soft); color: var(--accent);
  }
  .telemetry {
    margin-left: auto; font-size: 11px; color: var(--muted);
    padding: 4px 8px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg);
    white-space: nowrap;
  }

  /* Query & Params Bar */
  .params-bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    padding: 7px 12px; background: var(--surface); border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .params-bar.hidden { display: none; }
  .params-title { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .qs-input { min-width: 210px; max-width: 340px; flex: 1; height: 28px !important; }
  .param-pill {
    display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 8px;
    border-radius: 6px; border: 1px solid var(--border); background: var(--bg);
  }
  .param-pill.query .param-tag { color: var(--sky); }
  .param-pill.route .param-tag { color: var(--violet); }
  .param-pill.custom { border-color: var(--sky); background: var(--sky-soft); }
  .param-tag { font-size: 11px; font-weight: 600; }
  .param-pill input {
    height: 22px; width: 92px; border: none; background: transparent; padding: 0; font-size: 11px;
  }
  .param-add {
    display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 6px;
    border-radius: 6px; border: 1px dashed var(--border); background: var(--bg);
  }
  .param-add input { height: 22px; width: 64px; border: none; background: transparent; padding: 0; font-size: 11px; }
  .icon-btn {
    border: none; background: transparent; color: var(--muted); cursor: pointer;
    padding: 2px 4px; border-radius: 4px; font-size: 12px; line-height: 1;
  }
  .icon-btn:hover { background: var(--surface-2); color: var(--text); }

  /* Error Banner */
  .banner {
    padding: 7px 12px; font-size: 12px; border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
  }
  .banner.hidden { display: none; }
  .banner.err { background: rgba(185, 28, 28, 0.12); color: var(--err); }
  .banner.warn { background: rgba(180, 83, 9, 0.12); color: var(--warn); }

  /* 3-Pane Workspace */
  .workspace {
    display: grid; grid-template-columns: 290px minmax(0, 1fr) 300px;
    flex: 1; min-height: 0;
  }
  @media (max-width: 980px) {
    .workspace { grid-template-columns: 1fr; }
    .pane-left, .pane-right { display: none; }
  }
  .pane-left, .pane-right {
    display: flex; flex-direction: column; min-height: 0;
    background: var(--surface);
  }
  .pane-left { border-right: 1px solid var(--border); }
  .pane-right { border-left: 1px solid var(--border); }
  .tabs {
    display: flex; gap: 4px; padding: 6px 8px; border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  .tab {
    flex: 1; height: 28px; border: none; border-radius: 6px; background: transparent;
    color: var(--muted); font-size: 12px; font-weight: 600; cursor: pointer;
  }
  .tab.active { background: var(--surface-2); color: var(--text); }
  .pane-body { flex: 1; min-height: 0; overflow: auto; padding: 8px; }
  .search-box { padding: 8px; border-bottom: 1px solid var(--border); }
  .search-box input { width: 100%; }

  /* Tree rows */
  .tree-row {
    display: flex; align-items: center; gap: 5px; padding: 3px 6px; border-radius: 5px;
    cursor: pointer; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .tree-row:hover { background: var(--surface-2); }
  .tree-row.selected { background: var(--accent-soft); }
  .tree-toggle { width: 14px; text-align: center; color: var(--faint); flex-shrink: 0; font-size: 10px; }
  .tag-name { font-weight: 600; color: var(--accent); }
  .tag-text { color: var(--ok); }
  .tag-cls { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
  .tag-preview { color: var(--faint); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }

  /* Center Stage */
  .stage-wrap {
    position: relative; display: flex; flex-direction: column; align-items: center;
    overflow: auto; padding: 18px 24px 32px; min-height: 0;
    background-image:
      linear-gradient(to right, var(--grid) 1px, transparent 1px),
      linear-gradient(to bottom, var(--grid) 1px, transparent 1px);
    background-size: 20px 20px;
  }
  .stage-meta {
    display: inline-flex; align-items: center; gap: 8px; margin-bottom: 14px;
    padding: 4px 12px; border-radius: 999px; border: 1px solid var(--border);
    background: var(--surface); color: var(--muted); font-size: 11px;
  }
  .device-frame {
    position: relative; border-radius: 24px; border: 1px solid var(--border);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.16); overflow: hidden;
    transform-origin: top center; background: #ffffff;
  }
  .device-frame.desktop { border-radius: 10px; }
  .stage-canvas { position: relative; overflow: hidden; user-select: none; }
  .paint-node { position: absolute; box-sizing: border-box; cursor: pointer; }
  .paint-node.wireframe { outline: 1px dashed rgba(180, 66, 28, 0.45); }
  .paint-node.hovered { outline: 1.5px solid #0ea5e9 !important; z-index: 9998; }
  .paint-node.selected { outline: 2px solid #ff8956 !important; z-index: 9999; }

  /* Tables & key-values */
  .sec-title {
    font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
    color: var(--muted); margin: 12px 0 6px;
  }
  .sec-title:first-child { margin-top: 2px; }
  .kv-list { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .kv-row {
    display: flex; justify-content: space-between; gap: 8px; padding: 5px 8px;
    border-top: 1px solid var(--border); font-size: 11px;
  }
  .kv-row:first-child { border-top: none; }
  .kv-k { color: var(--muted); flex-shrink: 0; }
  .kv-v { text-align: right; word-break: break-all; font-weight: 500; }
  .swatch {
    display: inline-block; width: 10px; height: 10px; border-radius: 2px;
    border: 1px solid var(--border); vertical-align: middle; margin-right: 4px;
  }
  .diag { padding: 6px 8px; border-radius: 6px; font-size: 11px; margin-bottom: 5px; }
  .diag.error { background: rgba(185, 28, 28, 0.12); color: var(--err); }
  .diag.warning { background: rgba(180, 83, 9, 0.12); color: var(--warn); }
  pre.code-block {
    margin: 0; padding: 8px; border-radius: 8px; border: 1px solid var(--border);
    background: var(--bg); font-size: 11px; white-space: pre-wrap; word-break: break-all;
    max-height: 100%; overflow: auto;
  }
  .section-bar {
    display: flex; height: 10px; border-radius: 999px; overflow: hidden;
    background: var(--surface-2); margin-bottom: 8px;
  }
</style>
</head>
<body>
<div class="app">
  <header class="toolbar">
    <span class="brand">Bake Inspector</span>
    <span class="sep"></span>
    <select id="screen-select" title="Select baked screen"></select>
    <button id="btn-reload" class="btn" title="Reload .baked files from disk">Reload</button>
    <span class="sep"></span>
    <select id="preset-select" title="Viewport preset">
      <option value="ref">Ref</option>
      <option value="iphone-16">iPhone 16 (393×852)</option>
      <option value="iphone-se">iPhone SE (375×667)</option>
      <option value="pixel-8">Pixel 8 (412×915)</option>
      <option value="ipad">iPad (768×1024)</option>
      <option value="desktop">Desktop (960×640)</option>
      <option value="custom">Custom</option>
    </select>
    <span id="custom-size" style="display:none;align-items:center;gap:4px">
      <input id="custom-w" type="number" min="200" max="1920" value="390" style="width:66px" />
      <span>×</span>
      <input id="custom-h" type="number" min="200" max="1920" value="844" style="width:66px" />
    </span>
    <button id="btn-dark" class="btn">Light</button>
    <button id="btn-safe" class="btn active">Safe Area</button>
    <button id="btn-rtl" class="btn">RTL</button>
    <button id="btn-bounds" class="btn">Bounds</button>
    <button id="btn-params" class="btn">Params <span id="params-badge" class="badge" style="display:none">0</span></button>
    <select id="zoom-select" title="Zoom">
      <option value="fit">Fit</option>
      <option value="0.75">75%</option>
      <option value="1">100%</option>
      <option value="1.25">125%</option>
    </select>
    <span id="telemetry" class="telemetry mono">Loading…</span>
  </header>

  <div id="params-bar" class="params-bar hidden">
    <span class="params-title">Query &amp; Params</span>
    <input id="qs-input" type="text" class="qs-input mono" placeholder="?tab=recent&amp;q=shoes" />
    <div id="param-pills" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"></div>
    <div class="param-add">
      <input id="add-param-key" type="text" class="mono" placeholder="?key" />
      <span style="color:var(--faint)">=</span>
      <input id="add-param-val" type="text" class="mono" placeholder="val" />
      <button id="btn-add-param" class="icon-btn" title="Add query parameter">+</button>
    </div>
    <button id="btn-reset-params" class="btn" style="height:28px;margin-left:auto;display:none">Reset</button>
  </div>

  <div id="banner" class="banner hidden"></div>

  <div class="workspace">
    <aside class="pane-left">
      <div class="tabs">
        <button class="tab active" data-tab="tree">Tree <span id="tree-count" class="mono"></span></button>
        <button class="tab" data-tab="binary">Binary</button>
        <button class="tab" data-tab="css">CSS</button>
      </div>
      <div id="left-search" class="search-box">
        <input id="filter-input" type="text" placeholder="Filter tags, classes, text..." />
      </div>
      <div id="left-body" class="pane-body"></div>
    </aside>

    <main id="stage-wrap" class="stage-wrap">
      <div id="stage-meta" class="stage-meta mono"></div>
      <div id="stage-host"></div>
    </main>

    <aside class="pane-right">
      <div class="tabs">
        <button class="tab active" style="cursor:default">Inspector</button>
      </div>
      <div id="right-body" class="pane-body"></div>
    </aside>
  </div>
</div>

<script>
(() => {
  const INITIAL_CLI_PARAMS = ${initialParamsJson};
  const PRESETS = {
    'iphone-16': { width: 393, height: 852, safe: [59, 0, 34, 0], chrome: 'ios' },
    'iphone-se': { width: 375, height: 667, safe: [20, 0, 0, 0], chrome: 'ios' },
    'pixel-8':   { width: 412, height: 915, safe: [36, 0, 24, 0], chrome: 'android' },
    'ipad':      { width: 768, height: 1024, safe: [24, 0, 20, 0], chrome: 'ios' },
    'desktop':   { width: 960, height: 640, safe: [0, 0, 0, 0], chrome: 'desktop' },
  };
  const RESERVED_URL_KEYS = new Set(['screen','preset','w','h','dark','rtl','safe','bounds','params']);

  const state = {
    catalog: null,
    screenId: null,
    report: null,
    wasm: null,
    snapshot: null,
    loadMs: 0,
    commitMs: 0,
    preset: 'ref',
    customW: 390,
    customH: 844,
    dark: false,
    rtl: false,
    safe: true,
    bounds: false,
    zoom: 'fit',
    leftTab: 'tree',
    filter: '',
    cssFilter: '',
    collapsed: new Set(),
    selectedId: null,
    hoveredId: null,
    paramsOpen: false,
    paramValues: Object.assign({}, INITIAL_CLI_PARAMS),
  };

  const $ = (id) => document.getElementById(id);
  const dec = new TextDecoder('utf-8');
  const enc = new TextEncoder();

  function esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function fmtBytes(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function argbCss(c) {
    const u = c >>> 0;
    const a = ((u >>> 24) & 255) / 255;
    if (a === 0) return 'transparent';
    const r = (u >>> 16) & 255, g = (u >>> 8) & 255, b = u & 255;
    return a >= 0.999 ? 'rgb(' + r + ',' + g + ',' + b + ')' : 'rgba(' + r + ',' + g + ',' + b + ',' + a.toFixed(3) + ')';
  }
  function argbHex(c) {
    const u = c >>> 0;
    const h = (n) => n.toString(16).padStart(2, '0');
    const a = (u >>> 24) & 255, r = (u >>> 16) & 255, g = (u >>> 8) & 255, b = u & 255;
    return a === 255 ? '#' + h(r) + h(g) + h(b) : '#' + h(r) + h(g) + h(b) + h(a);
  }

  function showBanner(kind, text) {
    const el = $('banner');
    if (!text) { el.className = 'banner hidden'; el.textContent = ''; return; }
    el.className = 'banner ' + kind;
    el.innerHTML = '<span class="mono">' + esc(text) + '</span><button class="icon-btn" id="banner-close">✕</button>';
    $('banner-close').onclick = () => showBanner(null, '');
  }

  // Minimal Rust WASM engine bridge matching docs/src/components/studio/wasm-engine.ts
  async function createWasmEngine() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const measureW = (t, fs, wt) => {
      if (!t) return 0;
      if (ctx) { ctx.font = wt + ' ' + fs + 'px ' + FONT; return ctx.measureText(t).width; }
      return t.length * fs * 0.58;
    };
    const isCjk = (cp) => (cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xac00 && cp <= 0xd7af);
    const measureText = (text, fontSize, weight, maxLines, maxW) => {
      const fs = Math.max(1, fontSize || 14);
      const wt = Math.max(100, Math.min(900, Math.round((weight || 400) / 100) * 100));
      const lineH = Math.max(1, Math.ceil(fs * 1.25));
      if (!text) return [0, lineH];
      const lim = Number.isFinite(maxW) && maxW > 0 ? maxW : Infinity;
      const lines = [];
      for (const para of text.split('\\n')) {
        if (!Number.isFinite(lim) || maxLines === 1 || measureW(para, fs, wt) <= lim) {
          lines.push(para); continue;
        }
        let cur = '';
        for (const ch of para) {
          const cand = cur + ch;
          if (cur && measureW(cand, fs, wt) > lim) {
            if (ch === ' ') { lines.push(cur); cur = ''; continue; }
            const sp = !isCjk(ch.codePointAt(0) || 0) ? cur.lastIndexOf(' ') : -1;
            if (sp > 0) { lines.push(cur.slice(0, sp)); cur = cur.slice(sp + 1) + ch; }
            else { lines.push(cur); cur = ch; }
          } else { cur = cand; }
        }
        if (cur) lines.push(cur);
      }
      if (maxLines > 0 && lines.length > maxLines) lines.length = maxLines;
      let widest = 0;
      for (const l of lines) widest = Math.max(widest, measureW(l, fs, wt));
      const finalW = lines.length > 1 && Number.isFinite(lim) ? lim : Math.min(Math.ceil(widest + 2), lim);
      return [finalW, Math.max(1, lines.length) * lineH];
    };

    let exp = null;
    const res = await fetch('/api/wasm');
    if (!res.ok) return null;
    const imports = {
      env: {
        env_measure_text(ptr, len, fs, wt, maxLines, maxW, outW, outH) {
          if (!exp) return;
          const t = len > 0 ? dec.decode(new Uint8Array(exp.memory.buffer, ptr, len)) : '';
          const [w, h] = measureText(t, fs, wt, maxLines, maxW);
          const dv = new DataView(exp.memory.buffer);
          dv.setFloat32(outW, w, true);
          dv.setFloat32(outH, h, true);
        },
      },
    };
    const bytes = await res.arrayBuffer();
    const loaded = await WebAssembly.instantiate(bytes, imports);
    exp = loaded.instance.exports;
    const session = exp.studio_create();

    const alloc = (u8) => {
      if (!u8.byteLength) return [0, 0];
      const p = exp.wasm_alloc(u8.byteLength);
      new Uint8Array(exp.memory.buffer, p, u8.byteLength).set(u8);
      return [p, u8.byteLength];
    };
    const free = (p, l) => { if (p && l) exp.wasm_dealloc(p, l); };
    const readErr = () => {
      const p = exp.studio_get_error_ptr(session), l = exp.studio_get_error_len(session);
      return p && l ? dec.decode(new Uint8Array(exp.memory.buffer, p, l)) : 'WASM error';
    };
    const readSnap = () => {
      const p = exp.studio_get_snapshot_ptr(session), l = exp.studio_get_snapshot_len(session);
      return JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, p, l)));
    };
    return {
      loadBaked(u8, paramsJson) {
        const t0 = performance.now();
        const [bp, bl] = alloc(u8);
        const [pp, pl] = alloc(paramsJson ? enc.encode(paramsJson) : new Uint8Array(0));
        try {
          const code = exp.studio_load_baked(session, bp, bl, pp, pl);
          return code === 0 ? { ok: true, ms: performance.now() - t0 } : { ok: false, code, message: readErr() };
        } finally { free(bp, bl); free(pp, pl); }
      },
      setParams(paramsJson) {
        const t0 = performance.now();
        const [pp, pl] = alloc(paramsJson ? enc.encode(paramsJson) : new Uint8Array(0));
        try {
          const code = exp.studio_set_params(session, pp, pl);
          return code === 0 ? { ok: true, ms: performance.now() - t0 } : { ok: false, code, message: readErr() };
        } finally { free(pp, pl); }
      },
      commit(w, h, dark, rtl, safe) {
        const t0 = performance.now();
        const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 2));
        const code = exp.studio_commit(session, w, h, dpr, dark ? 1 : 0, rtl ? 1 : 0, safe[0], safe[1], safe[2], safe[3]);
        if (code !== 0) throw new Error(readErr());
        return { snapshot: readSnap(), ms: performance.now() - t0 };
      },
      setScroll(id, sx, sy) {
        const code = exp.studio_set_scroll(session, id, sx, sy);
        if (code !== 0) throw new Error(readErr());
        return readSnap();
      },
    };
  }

  function currentScreen() {
    return state.catalog?.screens?.find((s) => s.id === state.screenId) ?? null;
  }

  function getDetectedParams() {
    const out = [];
    const seen = new Set();
    const push = (key, fallback) => {
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, fallback: fallback ?? '' });
    };
    for (const p of state.snapshot?.header?.detectedParams ?? []) push(p.key, p.fallback);
    for (const p of state.report?.params ?? []) push(p.key, p.fallback);
    const scr = currentScreen();
    for (const name of scr?.declaredSearch ?? []) push('search.' + name, '');
    for (const name of scr?.declaredParams ?? []) push('params.' + name, '');
    return out;
  }

  function classifyParam(p) {
    if (p.key.startsWith('search.')) return { group: 'query', name: p.key.slice(7), label: '?' + p.key.slice(7), rawKey: p.key, fallback: p.fallback };
    if (p.key.startsWith('params.')) return { group: 'route', name: p.key.slice(7), label: ':' + p.key.slice(7), rawKey: p.key, fallback: p.fallback };
    return { group: 'param', name: p.key, label: p.key, rawKey: p.key, fallback: p.fallback };
  }

  function nonEmptyParams() {
    const out = {};
    for (const [k, v] of Object.entries(state.paramValues)) if (v !== '') out[k] = v;
    return out;
  }

  function formatQueryBarString() {
    const detected = getDetectedParams();
    const detectedKeys = new Set(detected.map((d) => d.key));
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(state.paramValues)) {
      if (!v) continue;
      if (k.startsWith('search.')) sp.set(k.slice(7), v);
      else if (!k.startsWith('params.') && detectedKeys.has(k)) sp.set(k, v);
    }
    const s = sp.toString();
    return s ? '?' + s : '';
  }

  function applyQueryBarString(raw) {
    const detectedKeys = new Set(getDetectedParams().map((d) => d.key));
    const sp = new URLSearchParams(raw.trim().replace(/^\\?/, ''));
    const next = {};
    for (const [k, v] of Object.entries(state.paramValues)) {
      if (k.startsWith('params.') && v !== '') next[k] = v;
    }
    for (const [name, val] of sp.entries()) {
      const clean = name.trim();
      if (!clean) continue;
      if (detectedKeys.has('search.' + clean)) next['search.' + clean] = val;
      else if (detectedKeys.has(clean) && !clean.startsWith('params.')) next[clean] = val;
      else next['search.' + clean] = val;
    }
    replaceParams(next, false);
  }

  function syncUrlState() {
    const sp = new URLSearchParams();
    if (state.screenId) sp.set('screen', state.screenId);
    if (state.preset !== 'ref') sp.set('preset', state.preset);
    if (state.dark) sp.set('dark', '1');
    if (state.rtl) sp.set('rtl', '1');
    if (!state.safe) sp.set('safe', '0');
    if (state.bounds) sp.set('bounds', '1');
    for (const [k, v] of Object.entries(nonEmptyParams())) {
      if (k.startsWith('search.')) sp.set('q.' + k.slice(7), v);
      else if (k.startsWith('params.')) sp.set('p.' + k.slice(7), v);
      else sp.set('param.' + k, v);
    }
    history.replaceState(null, '', '?' + sp.toString());
  }

  function hydrateParamsFromUrl(detected) {
    const sp = new URLSearchParams(window.location.search);
    const detectedKeys = new Set(detected.map((d) => d.key));
    const jsonRaw = sp.get('params');
    if (jsonRaw) {
      try {
        const parsed = JSON.parse(jsonRaw);
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) state.paramValues[k] = String(v);
        }
      } catch {}
    }
    for (const [k, v] of sp.entries()) {
      if (RESERVED_URL_KEYS.has(k)) continue;
      if (k.startsWith('q.') && k.length > 2) state.paramValues['search.' + k.slice(2)] = v;
      else if (k.startsWith('p.') && k.length > 2) state.paramValues['params.' + k.slice(2)] = v;
      else if (k.startsWith('param.') && k.length > 6) state.paramValues[k.slice(6)] = v;
      else if (detectedKeys.has('search.' + k)) state.paramValues['search.' + k] = v;
      else if (detectedKeys.has('params.' + k)) state.paramValues['params.' + k] = v;
      else if (detectedKeys.has(k)) state.paramValues[k] = v;
    }
  }

  function getActiveViewport() {
    if (state.preset === 'custom') return { width: state.customW, height: state.customH, safe: [0,0,0,0], chrome: state.customW >= 560 ? 'desktop' : 'ios' };
    if (PRESETS[state.preset]) return PRESETS[state.preset];
    const rw = Math.round(state.snapshot?.header?.refWidth || state.report?.header?.refWidth || 390);
    const rh = Math.round(state.snapshot?.header?.refHeight || state.report?.header?.refHeight || 844);
    const chrome = rw >= 500 && rw >= rh * 0.75 ? 'desktop' : 'ios';
    return { width: rw, height: rh, safe: chrome === 'ios' ? [47, 0, 34, 0] : [0, 0, 0, 0], chrome };
  }

  function recommit() {
    if (!state.wasm || !state.snapshot) { renderAll(); return; }
    const vp = getActiveViewport();
    const safe = state.safe ? vp.safe : [0, 0, 0, 0];
    try {
      const r = state.wasm.commit(vp.width, vp.height, state.dark, state.rtl, safe);
      state.snapshot = r.snapshot;
      state.commitMs = r.ms;
    } catch (e) {
      showBanner('err', String(e));
    }
    renderAll();
  }

  function replaceParams(next, syncQsInput = true) {
    state.paramValues = next;
    syncUrlState();
    if (state.wasm) {
      const r = state.wasm.setParams(JSON.stringify(nonEmptyParams()));
      if (!r.ok) { showBanner('err', 'BakedError(' + r.code + '): ' + r.message); return; }
      state.loadMs = r.ms;
      recommit();
    } else {
      renderAll();
    }
    if (syncQsInput) $('qs-input').value = formatQueryBarString();
  }

  function resolveAssetUrl(src) {
    if (!src) return '';
    if (/^(?:https?:|data:|blob:|\/)/i.test(src)) return src;
    const clean = src.replace(/^asset:\/\//i, '').replace(/^\.?\//, '');
    return '/api/assets/' + encodeURIComponent(state.screenId) + '/' + clean.split('/').map(encodeURIComponent).join('/');
  }

  function renderParamsBar() {
    const detected = getDetectedParams();
    const activeCount = Object.keys(nonEmptyParams()).length;
    const shouldShow = state.paramsOpen || detected.length > 0 || activeCount > 0;
    const bar = $('params-bar');
    bar.className = shouldShow ? 'params-bar' : 'params-bar hidden';
    const badge = $('params-badge');
    const count = Math.max(detected.length, activeCount);
    badge.style.display = count > 0 ? 'inline-block' : 'none';
    badge.textContent = String(count);
    $('btn-params').classList.toggle('active', shouldShow);
    const fallbackByKey = new Map(detected.map((d) => [d.key, d.fallback ?? '']));
    const hasOverrides = Object.entries(state.paramValues).some(([k, v]) => {
      const fb = fallbackByKey.get(k);
      return fb !== undefined ? v !== fb : v !== '';
    });
    $('btn-reset-params').style.display = hasOverrides ? 'inline-flex' : 'none';
    if (document.activeElement !== $('qs-input')) {
      $('qs-input').value = formatQueryBarString();
    }

    const pills = $('param-pills');
    pills.innerHTML = '';
    const detectedKeys = new Set(detected.map((d) => d.key));

    for (const p of detected) {
      const info = classifyParam(p);
      const wrap = document.createElement('label');
      wrap.className = 'param-pill ' + info.group;
      wrap.innerHTML = '<span class="param-tag mono" title="' + esc(info.rawKey) + '">' + esc(info.label) + '</span>';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'mono';
      if (/image|img|url|photo/i.test(info.name)) inp.style.width = '220px';
      inp.placeholder = info.fallback || (/image|img|url|photo/i.test(info.name) ? 'https://...' : 'value');
      inp.value = info.rawKey in state.paramValues ? state.paramValues[info.rawKey] : info.fallback;
      inp.oninput = () => replaceParams(Object.assign({}, state.paramValues, { [info.rawKey]: inp.value }), true);
      wrap.appendChild(inp);
      pills.appendChild(wrap);
    }

    for (const [k, v] of Object.entries(nonEmptyParams())) {
      if (detectedKeys.has(k)) continue;
      const label = k.startsWith('search.') ? '?' + k.slice(7) : k.startsWith('params.') ? ':' + k.slice(7) : k;
      const wrap = document.createElement('span');
      wrap.className = 'param-pill custom';
      wrap.innerHTML = '<span class="param-tag mono">' + esc(label) + '=</span>';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'mono';
      inp.value = v;
      inp.oninput = () => replaceParams(Object.assign({}, state.paramValues, { [k]: inp.value }), true);
      const rm = document.createElement('button');
      rm.className = 'icon-btn';
      rm.textContent = '×';
      rm.onclick = () => {
        const copy = Object.assign({}, state.paramValues);
        delete copy[k];
        replaceParams(copy, true);
      };
      wrap.appendChild(inp);
      wrap.appendChild(rm);
      pills.appendChild(wrap);
    }
  }

  function renderStage() {
    const vp = getActiveViewport();
    const scr = currentScreen();
    const host = $('stage-host');
    const meta = $('stage-meta');
    const totalBytes = state.snapshot?.header?.totalBytes ?? state.report?.bytes ?? 0;
    meta.innerHTML = '<strong>' + esc(scr?.label ?? '') + '</strong> · ' + vp.width + '×' + vp.height + ' · ' + fmtBytes(totalBytes);

    if (!state.snapshot) {
      host.innerHTML = '<div style="max-width:480px;padding:18px;border:1px solid var(--border);border-radius:12px;background:var(--surface);color:var(--muted)">' +
        '<div style="font-weight:700;color:var(--text);margin-bottom:6px">Visual WASM preview unavailable</div>' +
        '<div>Inspect the decoded view tree, binary sections, CSS, and diagnostics in the side panels. To enable live Rust layout preview, ensure <code>docs/public/studio/bake-core.wasm</code> exists or set <code>BAKE_STUDIO_WASM</code>.</div>' +
        '</div>';
      return;
    }

    const wrapRect = $('stage-wrap').getBoundingClientRect();
    const fitScale = Math.min(1, Math.max(0.35, Math.min((wrapRect.width - 56) / vp.width, (wrapRect.height - 90) / vp.height)));
    const scale = state.zoom === 'fit' ? fitScale : Number(state.zoom);

    const frame = document.createElement('div');
    frame.className = 'device-frame' + (vp.chrome === 'desktop' ? ' desktop' : '');
    frame.style.width = vp.width + 'px';
    frame.style.height = vp.height + 'px';
    frame.style.transform = 'scale(' + scale.toFixed(3) + ')';
    frame.style.background = state.snapshot.rootBgArgb ? argbCss(state.snapshot.rootBgArgb) : (state.dark ? '#111111' : '#ffffff');

    const canvas = document.createElement('div');
    canvas.className = 'stage-canvas';
    canvas.style.width = vp.width + 'px';
    canvas.style.height = vp.height + 'px';

    const paintList = [...(state.snapshot.paint ?? []), ...(state.snapshot.chrome ?? [])];
    for (const rec of paintList) {
      const el = document.createElement('div');
      el.className = 'paint-node' +
        (state.bounds ? ' wireframe' : '') +
        (rec.nodeId === state.hoveredId ? ' hovered' : '') +
        (rec.nodeId === state.selectedId ? ' selected' : '');
      const f = rec.frame;
      el.style.left = f.x + 'px';
      el.style.top = f.y + 'px';
      el.style.width = Math.max(0, f.w) + 'px';
      el.style.height = Math.max(0, f.h) + 'px';
      if (rec.opacity < 0.999) el.style.opacity = String(rec.opacity);
      if (rec.bgArgb) el.style.backgroundColor = argbCss(rec.bgArgb);
      if (rec.gradient && rec.gradient.colors?.length >= 2) {
        const stops = rec.gradient.colors.map((c, i) => argbCss(c) + (rec.gradient.stops?.[i] != null ? ' ' + Math.round(rec.gradient.stops[i] * 100) + '%' : '')).join(', ');
        el.style.backgroundImage = 'linear-gradient(' + rec.gradient.angleDeg + 'deg, ' + stops + ')';
      }
      const br = rec.borderRadii;
      if (br && (br[0] || br[1] || br[2] || br[3])) {
        el.style.borderRadius = br[0] + 'px ' + br[1] + 'px ' + br[2] + 'px ' + br[3] + 'px';
      }
      const bw = rec.borderWidths;
      if (bw && (bw[0] || bw[1] || bw[2] || bw[3])) {
        el.style.borderStyle = 'solid';
        el.style.borderWidth = bw[0] + 'px ' + bw[1] + 'px ' + bw[2] + 'px ' + bw[3] + 'px';
        el.style.borderColor = argbCss(rec.borderColors[0]) + ' ' + argbCss(rec.borderColors[1]) + ' ' + argbCss(rec.borderColors[2]) + ' ' + argbCss(rec.borderColors[3]);
      }
      if (rec.shadow && rec.shadow.opacity > 0) {
        el.style.boxShadow = rec.shadow.offsetX + 'px ' + rec.shadow.offsetY + 'px ' + rec.shadow.radius + 'px ' + argbCss(rec.shadow.colorArgb);
      }
      if (rec.clip && rec.clip.w > 0 && rec.clip.h > 0) {
        el.style.overflow = 'hidden';
      }

      const c = rec.content;
      if (c.kind === 'text') {
        if (c.text) {
          el.textContent = c.text;
          el.style.color = argbCss(c.colorArgb);
          el.style.fontSize = c.fontSize + 'px';
          el.style.fontWeight = String(c.fontWeight || 400);
          if (c.italic) el.style.fontStyle = 'italic';
          if (c.lineHeight > 0) el.style.lineHeight = c.lineHeight + 'px';
          el.style.textAlign = ['left','center','right','justify'][c.textAlign] || 'left';
          el.style.whiteSpace = c.maxLines === 1 ? 'nowrap' : 'pre-wrap';
          if (c.ellipsis) { el.style.overflow = 'hidden'; el.style.textOverflow = 'ellipsis'; }
          if (c.insets) el.style.padding = c.insets.map((n) => n + 'px').join(' ');
        } else if (f.w >= 24 && f.h >= 12) {
          const bar = document.createElement('div');
          bar.style.width = '68%';
          bar.style.height = Math.min(22, f.h) + 'px';
          bar.style.marginTop = Math.max(0, (f.h - Math.min(22, f.h)) / 2) + 'px';
          bar.style.borderRadius = '6px';
          bar.style.background = state.dark ? 'rgba(255,255,255,0.1)' : 'rgba(28,25,23,0.09)';
          el.appendChild(bar);
        }
      } else if (c.kind === 'image') {
        if (c.src) {
          const img = document.createElement('img');
          img.src = resolveAssetUrl(c.src);
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.objectFit = ['cover','contain','fill','none','scale-down'][c.objectFit] || 'cover';
          img.style.display = 'block';
          el.appendChild(img);
        } else {
          el.style.background = state.dark ? 'rgba(255,255,255,0.06)' : 'rgba(28,25,23,0.06)';
        }
      } else if (c.kind === 'svg') {
        el.style.color = argbCss(c.colorArgb);
        el.innerHTML = c.xml;
      } else if (c.kind === 'control') {
        el.style.display = 'flex'; el.style.alignItems = 'center';
        el.style.color = argbCss(c.colorArgb);
        el.style.fontSize = (c.fontSize || 14) + 'px';
        if (c.insets) el.style.padding = c.insets.map((n) => n + 'px').join(' ');
        el.textContent = c.value || c.placeholder || '[' + c.controlKind + ']';
      } else if (c.kind === 'header' || c.kind === 'tabBar' || c.kind === 'swiftUi' || c.kind === 'custom') {
        let label = c.kind;
        try {
          const parsed = JSON.parse(c.payload || '{}');
          if (parsed.title) label = c.kind + ': ' + parsed.title;
          else if (parsed.kind) label = 'SwiftUi.' + parsed.kind;
        } catch {}
        el.style.display = 'flex'; el.style.alignItems = 'center'; el.style.justifyContent = 'center';
        el.style.fontSize = '12px'; el.style.fontWeight = '600'; el.style.color = state.dark ? '#e5e5e5' : '#262626';
        el.textContent = label;
      }

      el.onclick = (ev) => { ev.stopPropagation(); state.selectedId = rec.nodeId; renderAll(); };
      el.onmouseenter = () => { if (state.hoveredId !== rec.nodeId) { state.hoveredId = rec.nodeId; updateHighlights(); } };
      el.onmouseleave = () => { if (state.hoveredId === rec.nodeId) { state.hoveredId = null; updateHighlights(); } };
      canvas.appendChild(el);
    }

    // Wheel scroll on scroll containers
    canvas.onwheel = (ev) => {
      const sc = (state.snapshot.scrollContainers ?? [])[0];
      if (!sc || !state.wasm) return;
      ev.preventDefault();
      const nextY = Math.max(0, Math.min(Math.max(0, sc.contentH - sc.viewportH), sc.scrollY + ev.deltaY));
      state.snapshot = state.wasm.setScroll(sc.nodeId, sc.scrollX, nextY);
      renderStage();
    };

    frame.appendChild(canvas);
    host.innerHTML = '';
    host.appendChild(frame);
  }

  function updateHighlights() {
    document.querySelectorAll('.paint-node').forEach((el) => el.classList.remove('hovered'));
    // Re-render stage cheaply only on click; hover uses tree selection highlight
  }

  function getActiveTree() {
    if (state.snapshot?.tree) return { mode: 'wasm', roots: state.snapshot.tree };
    if (state.report?.tree) return { mode: 'js', roots: state.report.tree };
    return { mode: 'none', roots: [] };
  }

  function findNodeById(roots, id) {
    for (const n of roots) {
      const nid = n.id ?? n.index;
      if (nid === id) return n;
      if (n.children) {
        const hit = findNodeById(n.children, id);
        if (hit) return hit;
      }
    }
    return null;
  }

  function renderLeftPane() {
    const body = $('left-body');
    const searchWrap = $('left-search');
    const filterInput = $('filter-input');
    const treeData = getActiveTree();
    $('tree-count').textContent = String(state.snapshot?.header?.nodeCount ?? state.report?.stats?.nodeCount ?? 0);

    if (state.leftTab === 'tree') {
      searchWrap.style.display = 'block';
      filterInput.placeholder = 'Filter tags, classes, text...';
      if (document.activeElement !== filterInput) filterInput.value = state.filter;
      const q = state.filter.trim().toLowerCase();
      body.innerHTML = '';
      const matches = (n) => {
        if (!q) return true;
        const cls = (n.classes ?? n.classList ?? []).join(' ').toLowerCase();
        return n.tag.toLowerCase().includes(q) || cls.includes(q) || (n.text || '').toLowerCase().includes(q) || ((n.customPayload || n.payload || '').toLowerCase().includes(q));
      };
      const subtreeMatches = (n) => matches(n) || (n.children ?? []).some(subtreeMatches);
      const walk = (nodes, depth) => {
        for (const n of nodes) {
          if (q && !subtreeMatches(n)) continue;
          const nid = n.id ?? n.index;
          const hasKids = (n.children ?? []).length > 0;
          const isCollapsed = state.collapsed.has(nid);
          const row = document.createElement('div');
          row.className = 'tree-row mono' + (nid === state.selectedId ? ' selected' : '');
          row.style.paddingLeft = (depth * 14 + 6) + 'px';
          const clsList = n.classes ?? n.classList ?? [];
          row.innerHTML =
            '<span class="tree-toggle">' + (hasKids ? (isCollapsed ? '▸' : '▾') : '') + '</span>' +
            '<span class="tag-name">' + esc(n.tag) + '</span>' +
            (clsList.length ? '<span class="tag-cls">.' + esc(clsList.slice(0, 2).join('.')) + '</span>' : '') +
            (n.text ? '<span class="tag-preview">"' + esc(n.text.slice(0, 32)) + '"</span>' : '');
          row.onclick = (e) => {
            if (e.target.classList.contains('tree-toggle') && hasKids) {
              if (isCollapsed) state.collapsed.delete(nid); else state.collapsed.add(nid);
              renderLeftPane();
              return;
            }
            state.selectedId = nid;
            renderAll();
          };
          body.appendChild(row);
          if (hasKids && !isCollapsed) walk(n.children, depth + 1);
        }
      };
      walk(treeData.roots, 0);
      if (!body.childElementCount) body.innerHTML = '<div style="color:var(--muted);padding:12px">No matching nodes.</div>';
      return;
    }

    if (state.leftTab === 'binary') {
      searchWrap.style.display = 'none';
      const h = state.report?.header ?? state.snapshot?.header;
      const scr = currentScreen();
      if (!h) { body.innerHTML = '<div style="color:var(--muted)">No snapshot loaded.</div>'; return; }
      const total = Math.max(1, h.totalBytes);
      const sec = state.report?.sections;
      const bars = sec ? [
        ['Nodes', sec.nodes.bytes, '#b4421c'],
        ['Styles', sec.styles.bytes, '#0ea5e9'],
        ['Strings', sec.strings.bytes, '#10b981'],
        ['CSS', sec.css.bytes, '#8b5cf6'],
        ['Attrs', sec.attrs.bytes, '#f59e0b'],
      ] : [];
      let html = '';
      if (bars.length) {
        html += '<div class="sec-title">Section Map (' + fmtBytes(h.totalBytes) + ')</div><div class="section-bar">' +
          bars.map(([name, b, col]) => '<div title="' + name + ': ' + fmtBytes(b) + '" style="width:' + ((b / total) * 100).toFixed(2) + '%;background:' + col + '"></div>').join('') +
          '</div>';
      }
      html += '<div class="sec-title">Header &amp; Pairing</div><div class="kv-list mono">';
      const pairs = [
        ['Format', 'binary .baked v' + h.version],
        ['Style / Kind', 'v' + h.styleSchema + ' / v' + h.kindTable],
        ['Nodes / Styles', h.nodeCount + ' / ' + h.styleCount],
        ['Viewport', Math.round(h.refWidth) + ' × ' + Math.round(h.refHeight)],
        ['HBC Identity', h.hbcIdentityHex ?? h.hbcIdentity ?? '0x0'],
        ['app.hbc Match', scr?.summary.hbcMatched === true ? '✓ matched' : scr?.summary.hbcMatched === false ? '✗ MISMATCH' : '—'],
        ['manifest.json', scr?.summary.manifestMatched === true ? '✓ sha256 ok' : scr?.summary.manifestMatched === false ? '✗ MISMATCH' : '—'],
      ];
      for (const [k, v] of pairs) html += '<div class="kv-row"><span class="kv-k">' + esc(k) + '</span><span class="kv-v">' + esc(v) + '</span></div>';
      html += '</div>';

      const diags = scr?.summary.diagnostics ?? [];
      if (diags.length) {
        html += '<div class="sec-title">Diagnostics (' + diags.length + ')</div>';
        for (const d of diags) {
          html += '<div class="diag ' + esc(d.severity) + ' mono"><strong>[' + esc(d.code) + ']</strong> ' + esc(d.message) + '</div>';
        }
      }
      body.innerHTML = html;
      return;
    }

    // CSS tab
    searchWrap.style.display = 'block';
    filterInput.placeholder = 'Search embedded CSS...';
    if (document.activeElement !== filterInput) filterInput.value = state.cssFilter;
    const rawCss = state.snapshot?.css ?? state.report?.css ?? '';
    const q = state.cssFilter.trim().toLowerCase();
    const shown = q ? rawCss.split('\\n').filter((l) => l.toLowerCase().includes(q)).join('\\n') : rawCss;
    body.innerHTML = '<pre class="code-block mono">' + esc(shown || '(empty)') + '</pre>';
  }

  function renderRightPane() {
    const body = $('right-body');
    const treeData = getActiveTree();
    const node = state.selectedId != null ? findNodeById(treeData.roots, state.selectedId) : null;
    if (!node) {
      body.innerHTML = '<div style="color:var(--muted);padding:12px">Click any node in the preview or tree to inspect its frame, styles, attributes, and payload.</div>';
      return;
    }
    let html = '<div class="sec-title">&lt;' + esc(node.tag) + '&gt; #' + esc(node.id ?? node.index) + '</div>';
    if (node.frame) {
      html += '<div class="kv-list mono">' +
        '<div class="kv-row"><span class="kv-k">Frame</span><span class="kv-v">x:' + Math.round(node.frame.x) + ' y:' + Math.round(node.frame.y) + ' w:' + Math.round(node.frame.w) + ' h:' + Math.round(node.frame.h) + '</span></div>' +
        '</div>';
    }
    const cls = node.classes ?? node.classList ?? [];
    if (cls.length) html += '<div class="sec-title">Classes</div><pre class="code-block mono">' + esc(cls.join(' ')) + '</pre>';
    if (node.text) html += '<div class="sec-title">Text</div><pre class="code-block mono">' + esc(node.text) + '</pre>';
    if (node.computed) {
      html += '<div class="sec-title">Computed Style</div><div class="kv-list mono">';
      const comp = node.computed;
      const entries = [
        ['display', comp.display],
        ['flexDirection', comp.flexDirection],
        ['position', comp.position],
        ['background', comp.bgArgb ? '<span class="swatch" style="background:' + argbCss(comp.bgArgb) + '"></span>' + argbHex(comp.bgArgb) : null],
        ['color', comp.colorArgb ? '<span class="swatch" style="background:' + argbCss(comp.colorArgb) + '"></span>' + argbHex(comp.colorArgb) : null],
        ['fontSize', comp.fontSize ? comp.fontSize + 'px' : null],
        ['fontWeight', comp.fontWeight],
        ['opacity', comp.opacity < 1 ? comp.opacity : null],
      ];
      for (const [k, v] of entries) {
        if (v == null || v === '') continue;
        html += '<div class="kv-row"><span class="kv-k">' + esc(k) + '</span><span class="kv-v">' + v + '</span></div>';
      }
      html += '</div>';
    }
    const inlineStyles = Array.isArray(node.inlineStyles)
      ? node.inlineStyles.map((s) => [s.key, s.value])
      : node.styles ? Object.entries(node.styles) : [];
    if (inlineStyles.length) {
      html += '<div class="sec-title">Inline Styles (' + inlineStyles.length + ')</div><div class="kv-list mono">';
      for (const [k, v] of inlineStyles) html += '<div class="kv-row"><span class="kv-k">' + esc(k) + '</span><span class="kv-v">' + esc(v) + '</span></div>';
      html += '</div>';
    }
    const attrs = node.attrs ? Object.entries(node.attrs) : [];
    if (attrs.length) {
      html += '<div class="sec-title">Attributes (' + attrs.length + ')</div><div class="kv-list mono">';
      for (const [k, v] of attrs) html += '<div class="kv-row"><span class="kv-k">' + esc(k) + '</span><span class="kv-v">' + esc(v) + '</span></div>';
      html += '</div>';
    }
    const payload = node.customPayload ?? node.payload ?? node.imageSrc;
    if (payload) {
      let pretty = payload;
      try { pretty = JSON.stringify(JSON.parse(payload), null, 2); } catch {}
      html += '<div class="sec-title">Payload</div><pre class="code-block mono">' + esc(pretty) + '</pre>';
    }
    body.innerHTML = html;
  }

  function renderAll() {
    document.documentElement.classList.toggle('dark', state.dark);
    $('btn-dark').textContent = state.dark ? 'Dark' : 'Light';
    $('btn-dark').classList.toggle('active', state.dark);
    $('btn-safe').classList.toggle('active', state.safe);
    $('btn-rtl').classList.toggle('active', state.rtl);
    $('btn-bounds').classList.toggle('active', state.bounds);
    $('telemetry').textContent = state.wasm && state.snapshot
      ? 'WASM · ' + state.commitMs.toFixed(1) + 'ms · ' + (state.snapshot.header?.nodeCount ?? 0) + ' nodes'
      : 'JS Decode · ' + (state.report?.stats?.nodeCount ?? 0) + ' nodes';
    renderParamsBar();
    renderLeftPane();
    renderStage();
    renderRightPane();
  }

  async function loadScreen(id, isFirstBoot = false) {
    state.screenId = id;
    state.selectedId = null;
    state.collapsed.clear();
    showBanner(null, '');

    const [repRes, binRes] = await Promise.all([
      fetch('/api/report/' + encodeURIComponent(id)),
      fetch('/api/baked/' + encodeURIComponent(id)),
    ]);
    state.report = repRes.ok ? await repRes.json() : null;
    const bytes = binRes.ok ? new Uint8Array(await binRes.arrayBuffer()) : null;

    if (isFirstBoot) {
      hydrateParamsFromUrl(getDetectedParams());
    }

    if (state.wasm && bytes) {
      const pJson = Object.keys(nonEmptyParams()).length ? JSON.stringify(nonEmptyParams()) : undefined;
      const r = state.wasm.loadBaked(bytes, pJson);
      if (!r.ok) {
        state.snapshot = null;
        showBanner('err', 'BakedError(' + r.code + '): ' + r.message);
      } else {
        state.loadMs = r.ms;
        const vp = getActiveViewport();
        const safe = state.safe ? vp.safe : [0, 0, 0, 0];
        const committed = state.wasm.commit(vp.width, vp.height, state.dark, state.rtl, safe);
        state.snapshot = committed.snapshot;
        state.commitMs = committed.ms;
        // Re-check detectedParams from WASM in case URL had plain query params
        if (isFirstBoot) {
          const before = JSON.stringify(nonEmptyParams());
          hydrateParamsFromUrl(getDetectedParams());
          const after = JSON.stringify(nonEmptyParams());
          if (before !== after) {
            state.wasm.setParams(after);
            const rec = state.wasm.commit(vp.width, vp.height, state.dark, state.rtl, safe);
            state.snapshot = rec.snapshot;
            state.commitMs = rec.ms;
          }
        }
      }
    } else {
      state.snapshot = null;
      if (state.report && !state.report.valid) {
        showBanner('err', (state.report.error?.variant ?? 'Error') + ': ' + (state.report.error?.message ?? 'Invalid snapshot'));
      }
    }
    syncUrlState();
    renderAll();
  }

  async function refreshCatalog(isFirstBoot = false) {
    const res = await fetch('/api/catalog');
    state.catalog = await res.json();
    const sel = $('screen-select');
    sel.innerHTML = '';
    for (const s of state.catalog.screens) {
      const opt = document.createElement('option');
      opt.value = s.id;
      const status = !s.summary.ok ? '✗ ' : s.summary.diagnostics.length ? '! ' : '✓ ';
      opt.textContent = status + s.label + ' (' + s.summary.nodeCount + ' nodes)';
      sel.appendChild(opt);
    }
    for (const d of state.catalog.dynamicScreens) {
      const opt = document.createElement('option');
      opt.disabled = true;
      opt.textContent = '— ' + d.screen + ' (bake: false)';
      sel.appendChild(opt);
    }
    const sp = new URLSearchParams(window.location.search);
    const wanted = isFirstBoot ? sp.get('screen') : state.screenId;
    const picked = state.catalog.screens.find((s) => s.id === wanted) ?? state.catalog.screens[0];
    if (picked) {
      sel.value = picked.id;
      await loadScreen(picked.id, isFirstBoot);
    } else {
      showBanner('warn', 'No .baked files found in ' + state.catalog.targetPath);
      renderAll();
    }
  }

  // Wire controls
  $('screen-select').onchange = (e) => void loadScreen(e.target.value, false);
  $('btn-reload').onclick = () => void refreshCatalog(false);
  $('preset-select').onchange = (e) => {
    state.preset = e.target.value;
    $('custom-size').style.display = state.preset === 'custom' ? 'inline-flex' : 'none';
    syncUrlState(); recommit();
  };
  $('custom-w').oninput = (e) => { state.customW = Math.max(200, Number(e.target.value) || 390); recommit(); };
  $('custom-h').oninput = (e) => { state.customH = Math.max(200, Number(e.target.value) || 844); recommit(); };
  $('btn-dark').onclick = () => { state.dark = !state.dark; syncUrlState(); recommit(); };
  $('btn-safe').onclick = () => { state.safe = !state.safe; syncUrlState(); recommit(); };
  $('btn-rtl').onclick = () => { state.rtl = !state.rtl; syncUrlState(); recommit(); };
  $('btn-bounds').onclick = () => { state.bounds = !state.bounds; syncUrlState(); renderAll(); };
  $('btn-params').onclick = () => { state.paramsOpen = !state.paramsOpen; renderParamsBar(); };
  $('zoom-select').onchange = (e) => { state.zoom = e.target.value; renderStage(); };
  $('qs-input').oninput = (e) => applyQueryBarString(e.target.value);
  $('btn-reset-params').onclick = () => replaceParams({}, true);
  const addCustomParam = () => {
    const rawKey = $('add-param-key').value.trim().replace(/^\\?/, '');
    if (!rawKey) return;
    const key = rawKey.startsWith('search.') || rawKey.startsWith('params.') ? rawKey : 'search.' + rawKey;
    const val = $('add-param-val').value;
    $('add-param-key').value = '';
    $('add-param-val').value = '';
    replaceParams(Object.assign({}, state.paramValues, { [key]: val }), true);
  };
  $('btn-add-param').onclick = addCustomParam;
  $('add-param-key').onkeydown = (e) => { if (e.key === 'Enter') addCustomParam(); };
  $('add-param-val').onkeydown = (e) => { if (e.key === 'Enter') addCustomParam(); };
  $('filter-input').oninput = (e) => {
    if (state.leftTab === 'css') state.cssFilter = e.target.value;
    else state.filter = e.target.value;
    renderLeftPane();
  };
  document.querySelectorAll('.pane-left .tab').forEach((btn) => {
    btn.onclick = () => {
      state.leftTab = btn.dataset.tab;
      document.querySelectorAll('.pane-left .tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderLeftPane();
    };
  });
  window.addEventListener('resize', () => { if (state.zoom === 'fit') renderStage(); });

  (async () => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('preset')) { state.preset = sp.get('preset'); $('preset-select').value = state.preset; }
    if (sp.get('dark') === '1') state.dark = true;
    if (sp.get('rtl') === '1') state.rtl = true;
    if (sp.get('safe') === '0') state.safe = false;
    if (sp.get('bounds') === '1') state.bounds = true;
    try { state.wasm = await createWasmEngine(); } catch { state.wasm = null; }
    await refreshCatalog(true);
  })();
})();
</script>
</body>
</html>`;
}
