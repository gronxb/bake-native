// Native `bake dev` Swiss Diagnostic Screen (never in `bake build` bundles).
// Runs inside Hermes right after `hmr-runtime.js` and before `host-runtime.js`.
//
// StyleSeed rule set: technical-instrument × product-ui × developer-tools × developer-platform
// × signal-coral (#EF4C16) × swiss.
// Full-bleed architectural layout (zero bottom grabber sheet, zero pink gradient wash, zero floating
// count pill): 3px semantic top rail, horizontal diagnostic tabs when multiple errors occur,
// Shiki-highlighted code block with column caret & click-to-open-in-editor, optional Hint block
// (only when supplied by compiler / fail-closed), collapsible internal stack frames, and a
// 44px-target bottom command strip with Signal Coral primary CTA ("Copy for AI").
//
// Classic ES5-safe script (no classes, no async functions) so `hermesc` compiles it cleanly.
(function (global) {
  'use strict';
  if (global.__bakeDevOverlay || global.__bakeBaking || global.__bakeBakePreview) return;

  var DEV_PREFIX = '\u0001bake:dev ';
  var SHEET_KEY = '__bake_dev_overlay__';
  var HANDLER_PRESS = 1;

  var OVERLAY_CSS = [
    '.bake-err-dialog {',
    '  position: fixed; inset: 0; width: 100%; height: 100%;',
    '  max-width: none; max-height: none;',
    '  box-sizing: border-box; margin: 0; border: none;',
    '  padding-top: env(safe-area-inset-top, 0px);',
    '  padding-right: env(safe-area-inset-right, 0px);',
    '  padding-bottom: env(safe-area-inset-bottom, 0px);',
    '  padding-left: env(safe-area-inset-left, 0px);',
    '  background-color: #151413;',
    '  display: flex; flex-direction: column;',
    // The modal sits in the app's root: name a family, or Windows falls back to Times New Roman.
    '  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;',
    '}',
    '.bake-err-card {',
    '  display: flex; flex-direction: column; flex: 1; min-height: 0;',
    '  background-color: #1a1817;',
    '}',
    '.bake-err-rail-syntax { height: 3px; flex-shrink: 0; background-color: #ef4c16; }',
    '.bake-err-rail-failclosed { height: 3px; flex-shrink: 0; background-color: #e68200; }',
    '.bake-err-rail-runtime { height: 3px; flex-shrink: 0; background-color: #ef4444; }',
    '.bake-err-topbar {',
    '  display: flex; flex-direction: row; align-items: center; justify-content: space-between;',
    '  flex-shrink: 0; gap: 8px; padding: 9px 14px;',
    '  background-color: #151413; border-bottom: 1px solid #2c2826;',
    '}',
    '.bake-err-brand-row { display: flex; flex-direction: row; align-items: center; gap: 8px; }',
    '.bake-err-brand-sq { width: 9px; height: 9px; border-radius: 2px; background-color: #ef4c16; }',
    '.bake-err-brand { color: #f7f3f1; font-size: 12px; font-weight: 700; }',
    '.bake-err-meta { color: #857b77; font-size: 11px; font-weight: 500; font-family: monospace; }',
    '.bake-err-state-chip {',
    '  background-color: rgba(74, 222, 128, 0.10); color: #4ade80;',
    '  border: 1px solid rgba(74, 222, 128, 0.28);',
    '  font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 4px;',
    '}',
    '.bake-err-state-chip-lost {',
    '  background-color: rgba(248, 113, 113, 0.10); color: #f87171;',
    '  border: 1px solid rgba(248, 113, 113, 0.28);',
    '  font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 4px;',
    '}',
    '.bake-err-tabs {',
    '  display: flex; flex-direction: row; flex-shrink: 0; gap: 6px;',
    '  padding: 8px 14px; background-color: #151413; border-bottom: 1px solid #2c2826;',
    '  overflow-x: auto;',
    '}',
    '.bake-err-tab {',
    '  display: flex; flex-direction: row; align-items: center; gap: 5px; flex-shrink: 0;',
    '  padding: 6px 10px; border-radius: 4px; background-color: #1a1817;',
    '  border: 1px solid #2c2826; color: #b8aeaa; font-size: 11px; font-weight: 600;',
    '}',
    '.bake-err-tab-active {',
    '  display: flex; flex-direction: row; align-items: center; gap: 5px; flex-shrink: 0;',
    '  padding: 6px 10px; border-radius: 4px; background-color: #23201e;',
    '  border: 1px solid rgba(255, 103, 60, 0.45); color: #f7f3f1; font-size: 11px; font-weight: 700;',
    '}',
    '.bake-err-head {',
    '  display: flex; flex-direction: column; flex-shrink: 0;',
    '  gap: 8px; padding: 12px 14px;',
    '  background-color: #1a1817; border-bottom: 1px solid #2c2826;',
    '}',
    '.bake-err-badge-row { display: flex; flex-direction: row; align-items: center; gap: 8px; flex-wrap: wrap; }',
    '.bake-err-badge-syntax {',
    '  flex-shrink: 0; white-space: nowrap;',
    '  background-color: rgba(239, 76, 22, 0.16); color: #ff7b54;',
    '  border: 1px solid rgba(255, 103, 60, 0.36);',
    '  font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em;',
    '  padding: 2px 7px; border-radius: 4px;',
    '}',
    '.bake-err-badge-failclosed {',
    '  flex-shrink: 0; white-space: nowrap;',
    '  background-color: rgba(230, 130, 0, 0.16); color: #ffb44c;',
    '  border: 1px solid rgba(255, 166, 87, 0.36);',
    '  font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em;',
    '  padding: 2px 7px; border-radius: 4px;',
    '}',
    '.bake-err-badge-runtime {',
    '  flex-shrink: 0; white-space: nowrap;',
    '  background-color: rgba(239, 68, 68, 0.16); color: #f87171;',
    '  border: 1px solid rgba(248, 113, 113, 0.36);',
    '  font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em;',
    '  padding: 2px 7px; border-radius: 4px;',
    '}',
    '.bake-err-rule {',
    '  flex-shrink: 0; white-space: nowrap; font-family: monospace;',
    '  background-color: #23201e; color: #b8aeaa; border: 1px solid #2c2826;',
    '  font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 4px;',
    '}',
    '.bake-err-title {',
    '  color: #f7f3f1; font-size: 15px; font-weight: 700; line-height: 21px;',
    '  overflow-wrap: break-word;',
    '}',
    '.bake-err-scroll {',
    '  display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto;',
    '}',
    '.bake-err-body {',
    '  display: flex; flex-direction: column; padding: 14px; gap: 12px;',
    '}',
    '.bake-err-msg {',
    '  color: #b8aeaa; font-size: 12px; line-height: 18px; padding: 10px 12px;',
    '  overflow-wrap: break-word; font-family: monospace;',
    '  background-color: #151413; border: 1px solid #2c2826; border-radius: 6px;',
    '}',
    '.bake-err-hint {',
    '  display: flex; flex-direction: column; gap: 4px; padding: 10px 12px;',
    '  background-color: #23201e; border: 1px solid #3e3835; border-radius: 6px;',
    '}',
    '.bake-err-hint-label { color: #ff7b54; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; }',
    '.bake-err-hint-text { color: #f7f3f1; font-size: 12px; line-height: 18px; overflow-wrap: break-word; }',
    '.bake-err-section {',
    '  color: #857b77; font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em;',
    '}',
    '.bake-err-codebox {',
    '  display: flex; flex-direction: column;',
    '  background-color: #11100f; border: 1px solid #3e3835; border-radius: 6px;',
    '  overflow: hidden;',
    '}',
    '.bake-err-codefile-btn {',
    '  display: flex; flex-direction: row; align-items: center; justify-content: space-between;',
    '  width: 100%; padding: 9px 12px; background-color: #151413;',
    '  border: none; border-bottom: 1px solid #2c2826;',
    '}',
    '.bake-err-codefile { color: #ff7b54; font-size: 11.5px; font-weight: 600; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-codeopen { color: #f7f3f1; font-size: 11px; font-weight: 600; }',
    '.bake-err-codelines {',
    '  display: flex; flex-direction: column; padding: 8px 6px; gap: 2px;',
    '}',
    '.bake-err-codeline {',
    '  display: block; color: #e5e9f0; font-family: monospace;',
    '  font-size: 11.5px; line-height: 18px; padding: 1px 6px;',
    '  white-space: pre-wrap; overflow-wrap: break-word;',
    '}',
    '.bake-err-codeline-hl {',
    '  display: block; color: #f7f3f1; font-family: monospace;',
    '  background-color: rgba(239, 76, 22, 0.16);',
    '  border-left-width: 3px; border-left-color: #ef4c16;',
    '  border-radius: 2px; padding: 2px 6px;',
    '  font-size: 11.5px; line-height: 18px;',
    '  white-space: pre-wrap; overflow-wrap: break-word;',
    '}',
    '.bake-err-caret {',
    '  display: block; color: #ff7b54; font-family: monospace; font-weight: 700;',
    '  background-color: rgba(239, 76, 22, 0.16);',
    '  border-left-width: 3px; border-left-color: #ef4c16;',
    '  font-size: 11.5px; line-height: 15px; padding: 0 6px 3px;',
    '  white-space: pre;',
    '}',
    '.bake-tok-ln { color: #665d59; }',
    '.bake-tok-ln-hl { color: #ff7b54; font-weight: 700; }',
    '.bake-tok-kw { color: #cba6f7; font-weight: 600; }',
    '.bake-tok-str { color: #a6e3a1; }',
    '.bake-tok-num { color: #fab387; }',
    '.bake-tok-cmt { color: #7f849c; font-style: italic; }',
    '.bake-tok-fn { color: #89b4fa; }',
    '.bake-tok-ty { color: #f9e2af; }',
    '.bake-tok-tag { color: #ff7b54; }',
    '.bake-tok-attr { color: #94e2d5; }',
    '.bake-tok-op { color: #d8dee9; }',
    '.bake-tok-punc { color: #9399b2; }',
    '.bake-tok-pl { color: #e5e9f0; }',
    '.bake-err-frames { display: flex; flex-direction: column; gap: 6px; }',
    '.bake-err-frame {',
    '  display: flex; flex-direction: column; gap: 2px;',
    '  padding: 8px 11px; background-color: #151413;',
    '  border: 1px solid #2c2826; border-radius: 6px;',
    '}',
    '.bake-err-frame-app {',
    '  display: flex; flex-direction: column; gap: 2px;',
    '  padding: 9px 11px; background-color: #1f1b19;',
    '  border: 1px solid #3e3835; border-left-width: 3px; border-left-color: #ef4c16;',
    '  border-radius: 6px;',
    '}',
    '.bake-err-fn-app { color: #f7f3f1; font-size: 12.5px; font-weight: 700; overflow-wrap: break-word; }',
    '.bake-err-loc-app { color: #ff7b54; font-size: 11px; font-weight: 600; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-fn { color: #b8aeaa; font-size: 12px; font-weight: 600; overflow-wrap: break-word; }',
    '.bake-err-loc { color: #857b77; font-size: 11px; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-toggle-frames {',
    '  display: flex; align-items: center; justify-content: center;',
    '  min-height: 36px; padding: 6px 12px; border-radius: 6px;',
    '  background-color: #151413; border: 1px solid #2c2826; color: #b8aeaa;',
    '  font-size: 11.5px; font-weight: 600;',
    '}',
    '.bake-err-dock {',
    '  display: flex; flex-direction: row; align-items: stretch; flex-shrink: 0;',
    '  gap: 8px; padding: 10px 14px;',
    '  background-color: #151413; border-top: 1px solid #3e3835;',
    '}',
    '.bake-err-btn-ai {',
    '  display: flex; flex: 1.3; align-items: center; justify-content: center;',
    '  min-height: 44px; background-color: #bd3400; color: #fffbf9;',
    '  border: 1px solid #ef4c16; border-radius: 6px;',
    '  padding: 0 10px; font-size: 12.5px; font-weight: 700;',
    '}',
    '.bake-err-btn-ai-done {',
    '  display: flex; flex: 1.3; align-items: center; justify-content: center;',
    '  min-height: 44px; background-color: #006425; color: #fffbf9;',
    '  border: 1px solid #16a34a; border-radius: 6px;',
    '  padding: 0 10px; font-size: 12.5px; font-weight: 700;',
    '}',
    '.bake-err-btn-reload {',
    '  display: flex; flex: 1; align-items: center; justify-content: center;',
    '  min-height: 44px; background-color: #23201e; color: #f7f3f1;',
    '  border: 1px solid #3e3835; border-radius: 6px;',
    '  padding: 0 10px; font-size: 12.5px; font-weight: 600;',
    '}',
    '.bake-err-btn-dismiss {',
    '  display: flex; align-items: center; justify-content: center;',
    '  min-height: 44px; background-color: #1a1817; color: #b8aeaa;',
    '  border: 1px solid #2c2826; border-radius: 6px;',
    '  padding: 0 12px; font-size: 12.5px; font-weight: 600;',
    '}',
  ].join('\n');

  var currentPayload = null;
  // A render error no error boundary caught unmounts React's root: the app behind the modal is
  // gone (Dismiss shows a blank window) until an update renders it again or the app reloads.
  var appUnmounted = false;
  var selectedIndex = 0;
  var showInternalFrames = false;
  var dialogNode = null;
  var dismissKey = 0;
  var reloadKey = 0;
  var copyAiKey = 0;
  var openFileKey = 0;
  var openFileTarget = null;
  var toggleFramesKey = 0;
  var tabKeys = [];
  var copyAiBtnNode = null;
  var copyAiLabelLeaf = null;
  var copyAiTimer = null;
  var sheetInstalled = false;
  var wrappedDispatch = null;
  var tagCache = null;
  var errorSeq = 0;

  function emitDevEvent(event) {
    try {
      var rawLog = global.__bakeRawConsoleLog || (global.console && global.console.log);
      if (typeof rawLog === 'function') {
        rawLog(DEV_PREFIX + JSON.stringify(event));
      }
    } catch (_e) {}
  }

  function resolveTagId(bn, name, fallback) {
    if (!tagCache && typeof bn.tagCount === 'function' && typeof bn.tagName === 'function') {
      tagCache = Object.create(null);
      var count = bn.tagCount();
      for (var i = 0; i < count; i++) {
        var tag = bn.tagName(i);
        if (tag) tagCache[tag] = i;
      }
    }
    if (tagCache && typeof tagCache[name] === 'number') return tagCache[name];
    return fallback;
  }

  function append(bn, parent, child) {
    bn.insert(parent, child, null);
    return child;
  }

  function createEl(bn, tagName, fallbackId, className, text) {
    var node = bn.create(resolveTagId(bn, tagName, fallbackId));
    if (className && typeof bn.className === 'function') bn.className(node, className);
    if (text !== undefined && text !== null && typeof bn.text === 'function') bn.text(node, String(text));
    return node;
  }

  function createTextBlock(bn, className, text) {
    // Nodes carrying `data-bake-text` are treated as unstyleable DOM `#text` runs by bake-core
    // (`is_text_run() == true`), which bypasses CSS selector matching. Wrap styled text in a
    // `<div>` carrying `className` so color, background, padding, and font rules apply on native.
    var leaf = createEl(bn, 'Text', 1, '', text);
    if (typeof bn.attr === 'function') bn.attr(leaf, 'data-bake-text', '1');
    if (!className) return leaf;
    var wrap = createEl(bn, 'div', 11, className);
    append(bn, wrap, leaf);
    return wrap;
  }

  function createButton(bn, className, label) {
    // Tag::Button has VIEW_KIND_VIEW in bake-core, so its label must be a child Tag::Text node.
    var btn = createEl(bn, 'button', 53, className);
    var leaf = createTextBlock(bn, '', label);
    append(bn, btn, leaf);
    return { btn: btn, leaf: leaf };
  }

  function createInlineSpan(bn, className, text) {
    var span = createEl(bn, 'span', 37, className);
    var leaf = createEl(bn, 'Text', 1, '', text);
    if (typeof bn.attr === 'function') bn.attr(leaf, 'data-bake-text', '1');
    append(bn, span, leaf);
    return span;
  }

  function computeSharedIndent(lines) {
    var min = 1e9;
    for (var i = 0; i < lines.length; i++) {
      var txt = lines[i] && typeof lines[i].text === 'string' ? lines[i].text : '';
      if (!txt.replace(/^\s+|\s+$/g, '')) continue;
      var j = 0;
      while (j < txt.length && (txt.charAt(j) === ' ' || txt.charAt(j) === '\t')) j++;
      if (j < min) min = j;
    }
    return min === 1e9 ? 0 : min;
  }

  function padTwo(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function shortFileName(path) {
    if (!path) return 'error';
    var normalized = String(path).replace(/\\/g, '/');
    var idx = normalized.lastIndexOf('/');
    return idx >= 0 ? normalized.slice(idx + 1) : normalized;
  }

  function appendCodeLine(bn, parent, row, padWidth, sharedIndent, highlightColumn) {
    var lineEl = createEl(bn, 'div', 11, row.highlight ? 'bake-err-codeline-hl' : 'bake-err-codeline');
    var numStr = String(row.line);
    while (numStr.length < padWidth) numStr = ' ' + numStr;
    var gutter = (row.highlight ? '> ' : '  ') + numStr + ' | ';
    append(bn, lineEl, createInlineSpan(bn, row.highlight ? 'bake-tok-ln-hl' : 'bake-tok-ln', gutter));
    var toks = Array.isArray(row.tokens) && row.tokens.length ? row.tokens : null;
    var skip = sharedIndent;
    if (toks) {
      for (var k = 0; k < toks.length; k++) {
        var tok = toks[k];
        if (!tok || !tok.v) continue;
        var val = String(tok.v);
        if (skip > 0) {
          var cut = Math.min(skip, val.length);
          val = val.slice(cut);
          skip -= cut;
        }
        if (!val) continue;
        append(bn, lineEl, createInlineSpan(bn, 'bake-tok-' + (tok.t || 'pl'), val));
      }
    } else if (row.text) {
      append(bn, lineEl, createInlineSpan(bn, 'bake-tok-pl', String(row.text).slice(sharedIndent)));
    }
    append(bn, parent, lineEl);

    if (row.highlight && highlightColumn > 0) {
      var padSpaces = '';
      for (var g = 0; g < gutter.length; g++) padSpaces += ' ';
      var rawLine = typeof row.text === 'string' ? row.text : '';
      var endCol = Math.max(sharedIndent, highlightColumn - 1);
      for (var s = sharedIndent; s < endCol; s++) {
        padSpaces += rawLine.charAt(s) === '\t' ? '\t' : ' ';
      }
      append(bn, parent, createTextBlock(bn, 'bake-err-caret', padSpaces + '^'));
    }
  }

  function buildFallbackAgentPrompt(payload) {
    if (!payload) return '';
    if (payload.agentPrompt && typeof payload.agentPrompt === 'string') return payload.agentPrompt;
    var lines = [];
    var meta = [];
    if (payload.target) meta.push(String(payload.target));
    if (payload.build) meta.push('build #' + payload.build);
    lines.push(
      'Fix this BakeNative ' +
        (payload.kind || 'runtime') +
        ' error' +
        (meta.length ? ' (' + meta.join(', ') + ')' : '') +
        ':',
    );
    lines.push('');
    lines.push('**Error:** `' + (payload.title || payload.message || 'Unknown error') + '`');
    if (payload.codeFrame && Array.isArray(payload.codeFrame.lines) && payload.codeFrame.lines.length) {
      var cf = payload.codeFrame;
      lines.push('**Location:** `' + cf.file + ':' + cf.line + ':' + cf.column + '`');
      lines.push('');
      lines.push('```tsx');
      lines.push('// ' + cf.file + ':' + cf.line + ':' + cf.column);
      for (var i = 0; i < cf.lines.length; i++) {
        var r = cf.lines[i];
        lines.push((r.highlight ? '> ' : '  ') + String(r.line) + ' | ' + r.text);
      }
      lines.push('```');
    }
    var frames = Array.isArray(payload.frames) ? payload.frames : [];
    if (frames.length) {
      lines.push('');
      lines.push('**Stack trace (source-mapped):**');
      for (var j = 0; j < Math.min(frames.length, 12); j++) {
        var f = frames[j];
        lines.push(
          '- `' +
            (f.functionName || '<anonymous>') +
            '` at `' +
            f.file +
            ':' +
            f.line +
            ':' +
            f.column +
            '`' +
            (f.isApp ? ' *(app)*' : ''),
        );
      }
    } else if (payload.rawStack) {
      lines.push('');
      lines.push('```text');
      lines.push(String(payload.rawStack).slice(0, 1500));
      lines.push('```');
    }
    lines.push('');
    lines.push('Please identify the root cause in the app source file above and fix it.');
    return lines.join('\n');
  }

  function flashCopyFeedback() {
    var bn = global.__bn;
    if (!bn || !copyAiBtnNode || !copyAiLabelLeaf) return;
    try {
      if (typeof bn.className === 'function') bn.className(copyAiBtnNode, 'bake-err-btn-ai-done');
      if (typeof bn.text === 'function') bn.text(copyAiLabelLeaf, 'Copied for AI \u2713');
      if (typeof bn.commit === 'function') bn.commit();
    } catch (_e) {}
    if (copyAiTimer && typeof global.clearTimeout === 'function') {
      try {
        global.clearTimeout(copyAiTimer);
      } catch (_e) {}
    }
    if (typeof global.setTimeout === 'function') {
      copyAiTimer = global.setTimeout(function () {
        copyAiTimer = null;
        if (!dialogNode || !copyAiBtnNode || !copyAiLabelLeaf) return;
        try {
          if (typeof bn.className === 'function') bn.className(copyAiBtnNode, 'bake-err-btn-ai');
          if (typeof bn.text === 'function') bn.text(copyAiLabelLeaf, 'Copy for AI');
          if (typeof bn.commit === 'function') bn.commit();
        } catch (_e) {}
      }, 2000);
    }
  }

  function ensureDispatchHook() {
    if (wrappedDispatch && global.__bnDispatch === wrappedDispatch) return;
    var existing = typeof global.__bnDispatch === 'function' ? global.__bnDispatch : null;
    wrappedDispatch = function (key, type, payload, extra) {
      if (dialogNode && (type === 'click' || type === 'press')) {
        if (copyAiKey && key === copyAiKey) {
          var prompt = buildFallbackAgentPrompt(currentPayload);
          emitDevEvent({ type: 'copyForAgent', text: prompt });
          flashCopyFeedback();
          return 1;
        }
        if (dismissKey && key === dismissKey) {
          api.hide();
          return 1;
        }
        if (reloadKey && key === reloadKey) {
          emitDevEvent({ type: 'reloadRequest' });
          return 1;
        }
        if (openFileKey && key === openFileKey && openFileTarget) {
          emitDevEvent({
            type: 'openEditor',
            file: openFileTarget.file,
            line: openFileTarget.line,
            column: openFileTarget.column,
          });
          return 1;
        }
        if (toggleFramesKey && key === toggleFramesKey) {
          showInternalFrames = !showInternalFrames;
          renderCurrent();
          return 1;
        }
        for (var t = 0; t < tabKeys.length; t++) {
          if (tabKeys[t] && tabKeys[t] === key) {
            selectedIndex = t;
            renderCurrent();
            return 1;
          }
        }
      }
      return existing ? existing(key, type, payload, extra) : 0;
    };
    global.__bnDispatch = wrappedDispatch;
  }

  function categoryMeta(category, kind) {
    var key = category || kind || 'runtime';
    if (key === 'syntax') {
      return { label: 'SYNTAX ERROR', rail: 'bake-err-rail-syntax', badge: 'bake-err-badge-syntax' };
    }
    if (key === 'failClosed') {
      return { label: 'FAIL-CLOSED', rail: 'bake-err-rail-failclosed', badge: 'bake-err-badge-failclosed' };
    }
    if (key === 'build') {
      return { label: 'BUILD ERROR', rail: 'bake-err-rail-syntax', badge: 'bake-err-badge-syntax' };
    }
    if (key === 'hmr') {
      return { label: 'HMR ERROR', rail: 'bake-err-rail-runtime', badge: 'bake-err-badge-runtime' };
    }
    if (key === 'unhandledRejection') {
      return { label: 'UNHANDLED REJECTION', rail: 'bake-err-rail-runtime', badge: 'bake-err-badge-runtime' };
    }
    return { label: 'RUNTIME ERROR', rail: 'bake-err-rail-runtime', badge: 'bake-err-badge-runtime' };
  }

  function teardownDialog() {
    dismissKey = 0;
    reloadKey = 0;
    copyAiKey = 0;
    openFileKey = 0;
    openFileTarget = null;
    toggleFramesKey = 0;
    tabKeys = [];
    copyAiBtnNode = null;
    copyAiLabelLeaf = null;
    if (copyAiTimer && typeof global.clearTimeout === 'function') {
      try {
        global.clearTimeout(copyAiTimer);
      } catch (_e) {}
      copyAiTimer = null;
    }
    var bn = global.__bn;
    if (!bn || !dialogNode) {
      dialogNode = null;
      return;
    }
    var node = dialogNode;
    dialogNode = null;
    try {
      if (typeof bn.hideOverlay === 'function') bn.hideOverlay(node);
      if (typeof bn.remove === 'function') bn.remove(bn.root(), node);
    } catch (_e) {}
  }

  function hide() {
    currentPayload = null;
    selectedIndex = 0;
    showInternalFrames = false;
    var hadDialog = dialogNode !== null;
    teardownDialog();
    var bn = global.__bn;
    if (hadDialog && bn && typeof bn.commit === 'function') {
      try {
        bn.commit();
      } catch (_e) {}
    }
  }

  function renderCurrent() {
    var payload = currentPayload;
    if (!payload) return;
    var bn = global.__bn;
    if (!bn || typeof bn.create !== 'function' || typeof bn.root !== 'function') return;

    teardownDialog();
    ensureDispatchHook();
    if (!sheetInstalled && typeof bn.stylesheet === 'function') {
      bn.stylesheet(OVERLAY_CSS, SHEET_KEY);
      sheetInstalled = true;
    }

    var items =
      Array.isArray(payload.items) && payload.items.length
        ? payload.items
        : [
            {
              category: payload.category || payload.kind,
              ruleId: payload.ruleId,
              title: payload.title || payload.message || 'Unexpected Error',
              message: payload.message || '',
              hint: payload.hint,
              file: payload.codeFrame && payload.codeFrame.file,
              line: payload.codeFrame && payload.codeFrame.line,
              column: payload.codeFrame && payload.codeFrame.column,
              codeFrame: payload.codeFrame || null,
            },
          ];
    if (selectedIndex < 0 || selectedIndex >= items.length) selectedIndex = 0;
    var singleItem = items.length === 1;
    var active = items[selectedIndex];
    var meta = categoryMeta(active.category || (singleItem ? payload.category : undefined), payload.kind);

    var dialog = createEl(bn, 'dialog', 29, 'bake-err-dialog');
    // A style scope: only OVERLAY_CSS styles the modal and it inherits nothing from the app, so
    // the app's CSS (a Preflight reset, a page font) cannot change it. Older hosts ignore this.
    if (typeof bn.attr === 'function') bn.attr(dialog, 'data-bake-style-scope', SHEET_KEY);
    var card = append(bn, dialog, createEl(bn, 'div', 11, 'bake-err-card'));

    // 3px semantic top rail
    append(bn, card, createEl(bn, 'div', 11, meta.rail));

    // Top Swiss status strip
    var topbar = append(bn, card, createEl(bn, 'div', 11, 'bake-err-topbar'));
    var brandRow = append(bn, topbar, createEl(bn, 'div', 11, 'bake-err-brand-row'));
    append(bn, brandRow, createEl(bn, 'div', 11, 'bake-err-brand-sq'));
    append(bn, brandRow, createTextBlock(bn, 'bake-err-brand', 'BakeNative Diagnostics'));
    var metaParts = [];
    if (payload.target) metaParts.push(String(payload.target));
    if (payload.build) metaParts.push('#' + payload.build);
    if (metaParts.length) {
      append(bn, topbar, createTextBlock(bn, 'bake-err-meta', metaParts.join(' · ')));
    }

    // Horizontal top diagnostic tabs when multiple errors exist in one build
    if (items.length > 1) {
      var tabs = append(bn, card, createEl(bn, 'div', 11, 'bake-err-tabs'));
      for (var t = 0; t < items.length; t++) {
        var it = items[t];
        var tabLabel = padTwo(t + 1) + ' ' + shortFileName(it.file || it.ruleId || 'error');
        var tabBtn = createButton(bn, t === selectedIndex ? 'bake-err-tab-active' : 'bake-err-tab', tabLabel);
        append(bn, tabs, tabBtn.btn);
        if (typeof bn.handlers === 'function') bn.handlers(tabBtn.btn, HANDLER_PRESS);
        tabKeys.push(typeof bn.key === 'function' ? bn.key(tabBtn.btn) : 0);
      }
    }

    // Diagnostic header: semantic badge + rule ID + headline
    var head = append(bn, card, createEl(bn, 'div', 11, 'bake-err-head'));
    var badgeRow = append(bn, head, createEl(bn, 'div', 11, 'bake-err-badge-row'));
    append(bn, badgeRow, createTextBlock(bn, meta.badge, meta.label));
    var ruleId = active.ruleId || (singleItem ? payload.ruleId : undefined);
    if (ruleId) {
      append(bn, badgeRow, createTextBlock(bn, 'bake-err-rule', String(ruleId)));
    }
    append(
      bn,
      badgeRow,
      appUnmounted
        ? createTextBlock(bn, 'bake-err-state-chip-lost', 'App unmounted')
        : createTextBlock(bn, 'bake-err-state-chip', 'App state kept'),
    );

    var titleText = active.title || (singleItem ? payload.title || payload.message : '') || 'Unexpected Error';
    append(bn, head, createTextBlock(bn, 'bake-err-title', titleText));

    // Scrollable inspectable evidence region
    var scroll = append(bn, card, createEl(bn, 'ScrollView', 3, 'bake-err-scroll'));
    var body = append(bn, scroll, createEl(bn, 'div', 11, 'bake-err-body'));

    var msgText = String((singleItem ? active.message || payload.message : active.message) || '');
    var redundantMsg = msgText && (msgText === titleText || titleText.slice(-msgText.length - 2) === ': ' + msgText);
    if (msgText && !redundantMsg) {
      append(bn, body, createTextBlock(bn, 'bake-err-msg', msgText));
    }

    // Shiki-highlighted source code block + clickable file header
    var cf = active.codeFrame || (singleItem ? payload.codeFrame : null);
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'SOURCE'));
      var box = append(bn, body, createEl(bn, 'div', 11, 'bake-err-codebox'));
      var fileBtn = createEl(bn, 'button', 53, 'bake-err-codefile-btn');
      append(bn, fileBtn, createTextBlock(bn, 'bake-err-codefile', cf.file + ':' + cf.line + ':' + cf.column));
      append(bn, fileBtn, createTextBlock(bn, 'bake-err-codeopen', 'Open'));
      append(bn, box, fileBtn);
      openFileTarget = { file: cf.file, line: cf.line, column: cf.column };
      if (typeof bn.handlers === 'function') bn.handlers(fileBtn, HANDLER_PRESS);
      if (typeof bn.key === 'function') openFileKey = bn.key(fileBtn);

      var linesBox = append(bn, box, createEl(bn, 'div', 11, 'bake-err-codelines'));
      var lastLineNum = cf.lines[cf.lines.length - 1] ? cf.lines[cf.lines.length - 1].line : cf.line;
      var padWidth = String(lastLineNum).length;
      var indent = computeSharedIndent(cf.lines);
      for (var i = 0; i < cf.lines.length; i++) {
        appendCodeLine(bn, linesBox, cf.lines[i], padWidth, indent, cf.column || 0);
      }
    }

    // Optional Hint (only when compiler / fail-closed rule provided one)
    var hintText = active.hint || (items.length === 1 ? payload.hint : '');
    if (hintText) {
      var hintBox = append(bn, body, createEl(bn, 'div', 11, 'bake-err-hint'));
      append(bn, hintBox, createTextBlock(bn, 'bake-err-hint-label', 'HINT'));
      append(bn, hintBox, createTextBlock(bn, 'bake-err-hint-text', String(hintText)));
    }

    // Source-mapped call stack (app frames first, internal frames collapsible)
    var frames = Array.isArray(payload.frames) ? payload.frames : [];
    if (frames.length && (payload.kind !== 'build' || items.length === 1)) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'CALL STACK (SOURCE-MAPPED)'));
      var framesBox = append(bn, body, createEl(bn, 'div', 11, 'bake-err-frames'));
      var appFrames = [];
      var otherFrames = [];
      for (var j = 0; j < frames.length; j++) {
        if (frames[j].isApp) appFrames.push(frames[j]);
        else otherFrames.push(frames[j]);
      }
      var visible = appFrames.length ? appFrames : frames;
      var visLimit = Math.min(visible.length, 10);
      for (var v = 0; v < visLimit; v++) {
        var f = visible[v];
        var fBox = append(bn, framesBox, createEl(bn, 'div', 11, f.isApp ? 'bake-err-frame-app' : 'bake-err-frame'));
        append(
          bn,
          fBox,
          createTextBlock(bn, f.isApp ? 'bake-err-fn-app' : 'bake-err-fn', f.functionName || '<anonymous>'),
        );
        append(
          bn,
          fBox,
          createTextBlock(bn, f.isApp ? 'bake-err-loc-app' : 'bake-err-loc', f.file + ':' + f.line + ':' + f.column),
        );
      }
      if (appFrames.length && otherFrames.length) {
        if (showInternalFrames) {
          var otherLimit = Math.min(otherFrames.length, 10);
          for (var o = 0; o < otherLimit; o++) {
            var of = otherFrames[o];
            var oBox = append(bn, framesBox, createEl(bn, 'div', 11, 'bake-err-frame'));
            append(bn, oBox, createTextBlock(bn, 'bake-err-fn', of.functionName || '<anonymous>'));
            append(bn, oBox, createTextBlock(bn, 'bake-err-loc', of.file + ':' + of.line + ':' + of.column));
          }
        }
        var toggleLabel = showInternalFrames
          ? 'Hide internal frames'
          : 'Show ' + otherFrames.length + ' internal frame' + (otherFrames.length === 1 ? '' : 's');
        var toggleBtn = createButton(bn, 'bake-err-toggle-frames', toggleLabel);
        append(bn, framesBox, toggleBtn.btn);
        if (typeof bn.handlers === 'function') bn.handlers(toggleBtn.btn, HANDLER_PRESS);
        if (typeof bn.key === 'function') toggleFramesKey = bn.key(toggleBtn.btn);
      }
    } else if (payload.rawStack) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'CALL STACK'));
      append(bn, body, createTextBlock(bn, 'bake-err-msg', String(payload.rawStack).slice(0, 2000)));
    }

    // Bottom full-width 44px command strip
    var dock = append(bn, card, createEl(bn, 'div', 11, 'bake-err-dock'));
    var copyAi = createButton(bn, 'bake-err-btn-ai', 'Copy for AI');
    var reload = createButton(bn, 'bake-err-btn-reload', 'Reload');
    var dismiss = createButton(bn, 'bake-err-btn-dismiss', 'Dismiss');
    append(bn, dock, copyAi.btn);
    append(bn, dock, reload.btn);
    append(bn, dock, dismiss.btn);
    copyAiBtnNode = copyAi.btn;
    copyAiLabelLeaf = copyAi.leaf;
    if (typeof bn.handlers === 'function') {
      bn.handlers(copyAi.btn, HANDLER_PRESS);
      bn.handlers(reload.btn, HANDLER_PRESS);
      bn.handlers(dismiss.btn, HANDLER_PRESS);
    }
    if (typeof bn.key === 'function') {
      copyAiKey = bn.key(copyAi.btn);
      reloadKey = bn.key(reload.btn);
      dismissKey = bn.key(dismiss.btn);
    }

    append(bn, bn.root(), dialog);
    if (typeof bn.showModal === 'function') bn.showModal(dialog);
    dialogNode = dialog;
    if (typeof bn.commit === 'function') bn.commit();
  }

  function show(payload) {
    if (!payload || typeof payload !== 'object') return;
    currentPayload = payload;
    selectedIndex = 0;
    showInternalFrames = false;
    renderCurrent();
  }

  function reportRuntimeError(info) {
    if (!info) return;
    errorSeq++;
    var kind = info.kind || 'runtime';
    if (kind === 'render') appUnmounted = true;
    var message = String(info.message || 'Unknown error');
    var name = String(info.name || (kind === 'unhandledRejection' ? 'UnhandledRejection' : 'Error'));
    var stack = String(info.stack || '');
    show({
      kind: kind,
      category: kind,
      title: name + ': ' + message.split('\n')[0],
      message: message,
      frames: [],
      codeFrame: null,
      rawStack: stack,
    });
    emitDevEvent({
      type: 'error',
      kind: kind,
      name: name,
      message: message,
      stack: stack,
    });
  }

  function reportHmrError(error, modules) {
    errorSeq++;
    var message = String((error && error.message) || error || 'HMR patch failed');
    var name = String((error && error.name) || 'Error');
    var stack = String((error && error.stack) || '');
    emitDevEvent({
      type: 'hmrError',
      kind: 'hmr',
      name: name,
      message: message,
      stack: stack,
      modules: Array.isArray(modules) ? modules : [],
    });
  }

  var api = {
    show: show,
    hide: hide,
    // hmr-runtime.js: an update applied without a new error, so the app rendered again.
    applied: function () {
      appUnmounted = false;
      hide();
    },
    isOpen: function () {
      return dialogNode !== null;
    },
    current: function () {
      return currentPayload;
    },
    errorSeq: function () {
      return errorSeq;
    },
    emitDevEvent: emitDevEvent,
  };

  global.__bakeDevOverlay = api;
  if (!global.__bakeReportError) {
    global.__bakeReportError = reportRuntimeError;
  }
  global.__bakeReportHmrError = reportHmrError;
})(globalThis);
