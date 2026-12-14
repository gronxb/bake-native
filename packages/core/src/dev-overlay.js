// Native `bake dev` error modal overlay (never in `bake build` bundles).
// Runs inside Hermes right after `hmr-runtime.js` and before `host-runtime.js`.
//
// StyleSeed rule set: developer-tools × product-ui × developer-platform × signal-coral (#EF4C16) × swiss.
// Warm dark-instrument shell with hairline borders, Signal Coral primary CTA ("Copy for AI")
// with WCAG AA+ contrast (#BD3400 + #FFFBF9 = 5.59:1), high-contrast error headline, highlighted
// source code frame, and source-mapped call stack.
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
    '  padding-top: calc(env(safe-area-inset-top, 0px) + 12px);',
    '  padding-right: calc(env(safe-area-inset-right, 0px) + 12px);',
    '  padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);',
    '  padding-left: calc(env(safe-area-inset-left, 0px) + 12px);',
    '  background-color: rgba(12, 10, 9, 0.92);',
    '  display: flex; flex-direction: column;',
    '}',
    '.bake-err-card {',
    '  display: flex; flex-direction: column; flex: 1; min-height: 0;',
    '  background-color: #141210; border: 1px solid #2c2623;',
    '  border-radius: 10px; overflow: hidden;',
    '}',
    '.bake-err-head {',
    '  display: flex; flex-direction: column; flex-shrink: 0;',
    '  gap: 10px; padding: 14px 16px;',
    '  background-color: #1b1715; border-bottom: 1px solid #2c2623;',
    '}',
    '.bake-err-status-row {',
    '  display: flex; flex-direction: row; align-items: center;',
    '  justify-content: space-between; gap: 8px;',
    '}',
    '.bake-err-badge-row { display: flex; flex-direction: row; align-items: center; gap: 8px; flex-wrap: wrap; }',
    '.bake-err-badge {',
    '  flex-shrink: 0; white-space: nowrap;',
    '  background-color: rgba(239, 76, 22, 0.16); color: #ffa288;',
    '  border: 1px solid rgba(239, 76, 22, 0.42);',
    '  font-size: 11px; font-weight: 700; letter-spacing: 0.04em;',
    '  padding: 3px 8px; border-radius: 5px;',
    '}',
    '.bake-err-meta { color: #a69b95; font-size: 12px; font-weight: 500; }',
    '.bake-err-title {',
    '  color: #fffbf9; font-size: 16px; font-weight: 700; line-height: 22px;',
    '  overflow-wrap: break-word;',
    '}',
    '.bake-err-actions {',
    '  display: flex; flex-direction: row; align-items: center; gap: 8px;',
    '}',
    '.bake-err-btn-ai {',
    '  display: flex; flex: 1; align-items: center; justify-content: center;',
    '  background-color: #bd3400; color: #fffbf9; border: 1px solid #ef4c16;',
    '  border-radius: 6px; padding: 9px 12px; font-size: 13px; font-weight: 700;',
    '}',
    '.bake-err-btn-ai-done {',
    '  display: flex; flex: 1; align-items: center; justify-content: center;',
    '  background-color: #006425; color: #fffbf9; border: 1px solid #16a34a;',
    '  border-radius: 6px; padding: 9px 12px; font-size: 13px; font-weight: 700;',
    '}',
    '.bake-err-btn-reload {',
    '  display: flex; align-items: center; justify-content: center;',
    '  background-color: #25201d; color: #f7f3f0; border: 1px solid #3a322e;',
    '  border-radius: 6px; padding: 9px 12px; font-size: 13px; font-weight: 600;',
    '}',
    '.bake-err-btn-dismiss {',
    '  display: flex; align-items: center; justify-content: center;',
    '  background-color: #141210; color: #b9ada7; border: 1px solid #2c2623;',
    '  border-radius: 6px; padding: 9px 11px; font-size: 13px; font-weight: 500;',
    '}',
    '.bake-err-scroll {',
    '  display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto;',
    '}',
    '.bake-err-body {',
    '  display: flex; flex-direction: column; padding: 14px 16px; gap: 14px;',
    '}',
    '.bake-err-msg {',
    '  color: #e7ded9; font-size: 12px; line-height: 18px; padding: 10px 12px;',
    '  overflow-wrap: break-word;',
    '  background-color: #1a1614; border: 1px solid #2c2623; border-radius: 6px;',
    '}',
    '.bake-err-section {',
    '  color: #9b8f89; font-size: 11px; font-weight: 700; letter-spacing: 0.06em;',
    '}',
    '.bake-err-codebox {',
    '  display: flex; flex-direction: column;',
    '  background-color: #0d0b0a; border: 1px solid #27221f; border-radius: 6px;',
    '  overflow: hidden;',
    '}',
    '.bake-err-codefile {',
    '  color: #ffa288; font-size: 12px; font-weight: 600;',
    '  padding: 8px 12px; background-color: #191513;',
    '  border-bottom: 1px solid #27221f; overflow-wrap: break-word;',
    '}',
    '.bake-err-codelines {',
    '  display: flex; flex-direction: column; padding: 8px 6px; gap: 2px;',
    '}',
    '.bake-err-codeline {',
    '  display: block; color: #f3ece8; font-family: monospace;',
    '  font-size: 11.5px; line-height: 17px; padding: 1px 6px;',
    '  white-space: pre-wrap; overflow-wrap: break-word;',
    '}',
    '.bake-err-codeline-hl {',
    '  display: block; color: #fffbf9; font-family: monospace;',
    '  background-color: rgba(239, 76, 22, 0.22);',
    '  border-left-width: 3px; border-left-color: #ef4c16;',
    '  border-radius: 3px; padding: 3px 6px;',
    '  font-size: 11.5px; line-height: 17px;',
    '  white-space: pre-wrap; overflow-wrap: break-word;',
    '}',
    '.bake-tok-ln { color: #7a6f69; }',
    '.bake-tok-ln-hl { color: #ff8a65; font-weight: 700; }',
    '.bake-tok-kw { color: #ff8a65; font-weight: 600; }',
    '.bake-tok-str { color: #98d89e; }',
    '.bake-tok-num { color: #f5b971; }',
    '.bake-tok-cmt { color: #8c807a; font-style: italic; }',
    '.bake-tok-fn { color: #82c6ff; }',
    '.bake-tok-ty { color: #f2c97d; }',
    '.bake-tok-tag { color: #ffa288; }',
    '.bake-tok-attr { color: #d2a8ff; }',
    '.bake-tok-op { color: #d6c7bf; }',
    '.bake-tok-punc { color: #9a8d86; }',
    '.bake-tok-pl { color: #f3ece8; }',
    '.bake-err-frames {',
    '  display: flex; flex-direction: column; gap: 6px;',
    '}',
    '.bake-err-frame {',
    '  display: flex; flex-direction: column; gap: 2px;',
    '  padding: 8px 11px; background-color: #171412;',
    '  border: 1px solid #25201d; border-radius: 6px;',
    '}',
    '.bake-err-frame-app {',
    '  display: flex; flex-direction: column; gap: 2px;',
    '  padding: 9px 11px; background-color: #1f1815;',
    '  border: 1px solid #3d2820; border-left-width: 3px; border-left-color: #ef4c16;',
    '  border-radius: 6px;',
    '}',
    '.bake-err-fn-app { color: #fffbf9; font-size: 12.5px; font-weight: 700; overflow-wrap: break-word; }',
    '.bake-err-loc-app { color: #ffa288; font-size: 11.5px; font-weight: 500; overflow-wrap: break-word; }',
    '.bake-err-fn { color: #b9ada7; font-size: 12px; font-weight: 600; overflow-wrap: break-word; }',
    '.bake-err-loc { color: #8c807a; font-size: 11px; overflow-wrap: break-word; }',
    '.bake-err-foot {',
    '  flex-shrink: 0; padding: 10px 16px; background-color: #100e0d;',
    '  border-top: 1px solid #241f1c; color: #8c807a; font-size: 11px;',
    '}',
  ].join('\n');

  var currentPayload = null;
  var dialogNode = null;
  var dismissKey = 0;
  var reloadKey = 0;
  var copyAiKey = 0;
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

  function appendCodeLine(bn, parent, row, padWidth) {
    var lineEl = createEl(bn, 'div', 11, row.highlight ? 'bake-err-codeline-hl' : 'bake-err-codeline');
    var numStr = String(row.line);
    while (numStr.length < padWidth) numStr = ' ' + numStr;
    var gutter = (row.highlight ? '> ' : '  ') + numStr + ' | ';
    append(bn, lineEl, createInlineSpan(bn, row.highlight ? 'bake-tok-ln-hl' : 'bake-tok-ln', gutter));
    var toks = Array.isArray(row.tokens) && row.tokens.length ? row.tokens : null;
    if (toks) {
      for (var k = 0; k < toks.length; k++) {
        var tok = toks[k];
        if (!tok || !tok.v) continue;
        append(bn, lineEl, createInlineSpan(bn, 'bake-tok-' + (tok.t || 'pl'), tok.v));
      }
    } else if (row.text) {
      append(bn, lineEl, createInlineSpan(bn, 'bake-tok-pl', row.text));
    }
    append(bn, parent, lineEl);
  }

  function append(bn, parent, child) {
    bn.insert(parent, child, null);
    return child;
  }

  function buildFallbackAgentPrompt(payload) {
    if (!payload) return '';
    if (payload.agentPrompt && typeof payload.agentPrompt === 'string') return payload.agentPrompt;
    var lines = [];
    var meta = [];
    if (payload.target) meta.push(String(payload.target));
    if (payload.build) meta.push('build #' + payload.build);
    lines.push('Fix this BakeNative ' + (payload.kind || 'runtime') + ' error' + (meta.length ? ' (' + meta.join(', ') + ')' : '') + ':');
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
        lines.push('- `' + (f.functionName || '<anonymous>') + '` at `' + f.file + ':' + f.line + ':' + f.column + '`' + (f.isApp ? ' *(app)*' : ''));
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
      }
      return existing ? existing(key, type, payload, extra) : 0;
    };
    global.__bnDispatch = wrappedDispatch;
  }

  function kindLabel(kind) {
    if (kind === 'build') return 'BUILD ERROR';
    if (kind === 'hmr') return 'HMR ERROR';
    if (kind === 'unhandledRejection') return 'UNHANDLED REJECTION';
    return 'RUNTIME ERROR';
  }

  function hide() {
    currentPayload = null;
    dismissKey = 0;
    reloadKey = 0;
    copyAiKey = 0;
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
      if (typeof bn.commit === 'function') bn.commit();
    } catch (_e) {}
  }

  function show(payload) {
    if (!payload || typeof payload !== 'object') return;
    hide();
    currentPayload = payload;
    var bn = global.__bn;
    if (!bn || typeof bn.create !== 'function' || typeof bn.root !== 'function') return;

    ensureDispatchHook();
    if (!sheetInstalled && typeof bn.stylesheet === 'function') {
      bn.stylesheet(OVERLAY_CSS, SHEET_KEY);
      sheetInstalled = true;
    }

    var dialog = createEl(bn, 'dialog', 29, 'bake-err-dialog');
    var card = append(bn, dialog, createEl(bn, 'div', 11, 'bake-err-card'));

    // Header: status + headline + clear action hierarchy (Signal Coral primary CTA = Copy for AI)
    var head = append(bn, card, createEl(bn, 'div', 11, 'bake-err-head'));
    var statusRow = append(bn, head, createEl(bn, 'div', 11, 'bake-err-status-row'));
    var badgeRow = append(bn, statusRow, createEl(bn, 'div', 11, 'bake-err-badge-row'));
    append(bn, badgeRow, createTextBlock(bn, 'bake-err-badge', kindLabel(payload.kind)));
    var metaParts = [];
    if (payload.target) metaParts.push(String(payload.target));
    if (payload.build) metaParts.push('build #' + payload.build);
    if (metaParts.length) {
      append(bn, badgeRow, createTextBlock(bn, 'bake-err-meta', metaParts.join(' · ')));
    }

    var titleText = payload.title || payload.message || 'Unexpected Error';
    append(bn, head, createTextBlock(bn, 'bake-err-title', titleText));

    var actions = append(bn, head, createEl(bn, 'div', 11, 'bake-err-actions'));
    var copyAi = createButton(bn, 'bake-err-btn-ai', 'Copy for AI');
    var reload = createButton(bn, 'bake-err-btn-reload', 'Reload');
    var dismiss = createButton(bn, 'bake-err-btn-dismiss', 'Dismiss');
    append(bn, actions, copyAi.btn);
    append(bn, actions, reload.btn);
    append(bn, actions, dismiss.btn);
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

    // Scrollable evidence body
    var scroll = append(bn, card, createEl(bn, 'ScrollView', 3, 'bake-err-scroll'));
    var body = append(bn, scroll, createEl(bn, 'div', 11, 'bake-err-body'));

    var msgText = payload.message ? String(payload.message) : '';
    var redundantMsg = msgText && (msgText === titleText || titleText.slice(-msgText.length - 2) === ': ' + msgText);
    if (msgText && !redundantMsg) {
      append(bn, body, createTextBlock(bn, 'bake-err-msg', msgText));
    }

    // Source code frame
    var cf = payload.codeFrame;
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'SOURCE'));
      var box = append(bn, body, createEl(bn, 'div', 11, 'bake-err-codebox'));
      append(bn, box, createTextBlock(bn, 'bake-err-codefile', cf.file + ':' + cf.line + ':' + cf.column));
      var linesBox = append(bn, box, createEl(bn, 'div', 11, 'bake-err-codelines'));
      var lastLineNum = cf.lines[cf.lines.length - 1] ? cf.lines[cf.lines.length - 1].line : cf.line;
      var padWidth = String(lastLineNum).length;
      for (var i = 0; i < cf.lines.length; i++) {
        appendCodeLine(bn, linesBox, cf.lines[i], padWidth);
      }
    }

    // Call stack
    var frames = Array.isArray(payload.frames) ? payload.frames : [];
    if (frames.length) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'CALL STACK (SOURCE-MAPPED)'));
      var framesBox = append(bn, body, createEl(bn, 'div', 11, 'bake-err-frames'));
      var limit = Math.min(frames.length, 14);
      for (var j = 0; j < limit; j++) {
        var f = frames[j];
        var fBox = append(bn, framesBox, createEl(bn, 'div', 11, f.isApp ? 'bake-err-frame-app' : 'bake-err-frame'));
        append(bn, fBox, createTextBlock(bn, f.isApp ? 'bake-err-fn-app' : 'bake-err-fn', f.functionName || '<anonymous>'));
        append(bn, fBox, createTextBlock(bn, f.isApp ? 'bake-err-loc-app' : 'bake-err-loc', f.file + ':' + f.line + ':' + f.column));
      }
    } else if (payload.rawStack) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'CALL STACK'));
      append(bn, body, createTextBlock(bn, 'bake-err-msg', String(payload.rawStack).slice(0, 2000)));
    }

    // Footer
    append(bn, card, createTextBlock(bn, 'bake-err-foot', 'Save to auto-dismiss · [a] copy for AI · [r] reload · [j] DevTools'));

    append(bn, bn.root(), dialog);
    if (typeof bn.showModal === 'function') bn.showModal(dialog);
    dialogNode = dialog;
    if (typeof bn.commit === 'function') bn.commit();
  }

  function reportRuntimeError(info) {
    if (!info) return;
    errorSeq++;
    var kind = info.kind || 'runtime';
    var message = String(info.message || 'Unknown error');
    var name = String(info.name || (kind === 'unhandledRejection' ? 'UnhandledRejection' : 'Error'));
    var stack = String(info.stack || '');
    show({
      kind: kind,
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
