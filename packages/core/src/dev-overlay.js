// Native `bake dev` error modal (never in `bake build` bundles).
// Runs inside Hermes right after `hmr-runtime.js` and before `host-runtime.js`.
//
// The error message is the loudest thing on screen. One accent color marks the kind of error and
// the failing line; everything else is neutral gray text without boxes, badges or rails. Below it:
// the file (press to open the editor), the highlighted code with a column caret, an optional hint,
// the app's stack frames (internal ones folded), and three equal actions: Copy error, Reload, Dismiss.
//
// Classic ES5-safe script (no classes, no async functions) so `hermesc` compiles it cleanly.
(function (global) {
  'use strict';
  if (global.__bakeDevOverlay || global.__bakeBaking || global.__bakeBakePreview) return;

  var DEV_PREFIX = '\u0001bake:dev ';
  var SHEET_KEY = '__bake_dev_overlay__';
  var HANDLER_PRESS = 1;
  // Copies the error, code frame and stack as a Markdown prompt for a coding agent.
  var COPY_LABEL = 'Copy error';

  var OVERLAY_CSS = [
    '.bake-err-dialog {',
    '  position: fixed; inset: 0; width: 100%; height: 100%;',
    '  max-width: none; max-height: none;',
    '  box-sizing: border-box; margin: 0; border: none;',
    '  padding-top: env(safe-area-inset-top, 0px);',
    '  padding-right: env(safe-area-inset-right, 0px);',
    '  padding-bottom: env(safe-area-inset-bottom, 0px);',
    '  padding-left: env(safe-area-inset-left, 0px);',
    '  background-color: #161616;',
    '  display: flex; flex-direction: column;',
    // The modal sits in the app's root: name a family, or Windows falls back to Times New Roman.
    '  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;',
    '}',
    '.bake-err-card { display: flex; flex-direction: column; flex: 1; min-height: 0; background-color: #161616; }',
    // One line saying what kind of error this is, then the error itself as the largest text.
    '.bake-err-topbar {',
    '  display: flex; flex-direction: row; align-items: center; flex-shrink: 0;',
    '  gap: 10px; padding: 18px 18px 0;',
    '}',
    '.bake-err-kind-error { color: #ff6369; font-size: 13px; font-weight: 600; }',
    '.bake-err-kind-warn { color: #f5b14c; font-size: 13px; font-weight: 600; }',
    '.bake-err-rule { color: #737373; font-size: 12px; font-family: monospace; }',
    '.bake-err-spacer { flex: 1; }',
    '.bake-err-state { color: #737373; font-size: 12px; }',
    '.bake-err-state-lost { color: #f87171; font-size: 12px; }',
    '.bake-err-head { display: flex; flex-direction: column; flex-shrink: 0; gap: 6px; padding: 8px 18px 0; }',
    '.bake-err-title {',
    '  color: #ededed; font-size: 18px; font-weight: 600; line-height: 25px;',
    '  overflow-wrap: break-word;',
    '}',
    '.bake-err-msg {',
    '  color: #a3a3a3; font-size: 12.5px; line-height: 19px; font-family: monospace;',
    '  overflow-wrap: break-word;',
    '}',
    '.bake-err-tabs {',
    '  display: flex; flex-direction: row; flex-shrink: 0; gap: 4px;',
    '  padding: 12px 14px 0; overflow-x: auto;',
    '}',
    '.bake-err-tab {',
    '  flex-shrink: 0; padding: 6px 8px; border-radius: 6px;',
    '  color: #737373; font-size: 12px; font-family: monospace;',
    '}',
    '.bake-err-tab-active {',
    '  flex-shrink: 0; padding: 6px 8px; border-radius: 6px; background-color: #262626;',
    '  color: #ededed; font-size: 12px; font-family: monospace;',
    '}',
    '.bake-err-scroll { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto; }',
    '.bake-err-body { display: flex; flex-direction: column; padding: 18px; gap: 20px; }',
    '.bake-err-source { display: flex; flex-direction: column; gap: 8px; }',
    // <button> starts with the platform face and outset border (user-agent sheet); every button here
    // paints its own, so it reads as text on the card.
    '.bake-err-codefile-btn {',
    '  display: flex; flex-direction: row; align-self: flex-start; padding: 2px 0;',
    '  background-color: transparent; border: none;',
    '}',
    '.bake-err-codefile { color: #a3a3a3; font-size: 12px; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-codebox {',
    '  display: flex; flex-direction: column; padding: 10px 0;',
    '  background-color: #0e0e0e; border-radius: 8px; overflow: hidden;',
    '}',
    '.bake-err-codeline {',
    '  display: block; color: #d4d4d4; font-family: monospace;',
    '  font-size: 12px; line-height: 19px; padding: 0 12px;',
    '  white-space: pre-wrap; overflow-wrap: break-word;',
    '}',
    '.bake-err-codeline-hl {',
    '  display: block; color: #d4d4d4; font-family: monospace;',
    '  background-color: rgba(255, 99, 105, 0.12);',
    '  font-size: 12px; line-height: 19px; padding: 0 12px;',
    '  white-space: pre-wrap; overflow-wrap: break-word;',
    '}',
    '.bake-err-caret {',
    '  display: block; color: #ff6369; font-family: monospace;',
    '  font-size: 12px; line-height: 15px; padding: 0 12px;',
    '  white-space: pre;',
    '}',
    '.bake-tok-ln { color: #525252; }',
    '.bake-tok-ln-hl { color: #ff6369; }',
    '.bake-tok-kw { color: #c4a1ff; }',
    '.bake-tok-str { color: #a3d39c; }',
    '.bake-tok-num { color: #e6c384; }',
    '.bake-tok-cmt { color: #6e6e6e; font-style: italic; }',
    '.bake-tok-fn { color: #8ab4f8; }',
    '.bake-tok-ty { color: #e6c384; }',
    '.bake-tok-tag { color: #8ab4f8; }',
    '.bake-tok-attr { color: #c4a1ff; }',
    '.bake-tok-op { color: #a3a3a3; }',
    '.bake-tok-punc { color: #8c8c8c; }',
    '.bake-tok-pl { color: #d4d4d4; }',
    '.bake-err-hint { display: block; color: #a3a3a3; font-size: 13.5px; line-height: 20px; overflow-wrap: break-word; }',
    '.bake-err-hint-label { color: #ededed; font-weight: 600; }',
    '.bake-err-hint-text { color: #a3a3a3; }',
    '.bake-err-section { color: #a3a3a3; font-size: 13px; font-weight: 600; }',
    '.bake-err-stack { display: flex; flex-direction: column; gap: 8px; }',
    '.bake-err-frames { display: flex; flex-direction: column; gap: 10px; }',
    '.bake-err-frame { display: flex; flex-direction: column; gap: 2px; }',
    '.bake-err-fn-app { color: #ededed; font-size: 12.5px; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-fn { color: #a3a3a3; font-size: 12.5px; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-loc { color: #737373; font-size: 11.5px; font-family: monospace; overflow-wrap: break-word; }',
    '.bake-err-toggle-frames {',
    '  display: flex; flex-direction: row; align-self: flex-start; padding: 4px 0;',
    '  background-color: transparent; border: none; color: #737373; font-size: 12.5px;',
    '}',
    '.bake-err-rawstack {',
    '  color: #a3a3a3; font-size: 11.5px; line-height: 17px; font-family: monospace;',
    '  overflow-wrap: break-word;',
    '}',
    // Three equal, quiet actions; none competes with the error for attention.
    '.bake-err-dock {',
    '  display: flex; flex-direction: row; align-items: stretch; flex-shrink: 0;',
    '  border-top: 1px solid #262626;',
    '}',
    '.bake-err-btn {',
    '  display: flex; flex: 1; align-items: center; justify-content: center;',
    '  min-height: 48px; padding: 0 8px; color: #d4d4d4; font-size: 14px; font-weight: 500;',
    '  background-color: transparent; border: none;',
    '}',
    '.bake-err-btn-sep {',
    '  display: flex; flex: 1; align-items: center; justify-content: center;',
    '  min-height: 48px; padding: 0 8px; color: #d4d4d4; font-size: 14px; font-weight: 500;',
    '  background-color: transparent; border: none; border-left: 1px solid #262626;',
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
    var wrap = createEl(bn, 'View', 0, className);
    append(bn, wrap, leaf);
    return wrap;
  }

  function createButton(bn, className, label) {
    var btn = createEl(bn, 'View', 0, className);
    if (typeof bn.attr === 'function') bn.attr(btn, 'role', 'button');
    var leaf = createTextBlock(bn, '', label);
    append(bn, btn, leaf);
    return { btn: btn, leaf: leaf };
  }

  function createInlineSpan(bn, className, text) {
    var span = createEl(bn, 'Text', 1, className);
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

  function shortFileName(path) {
    if (!path) return 'error';
    var normalized = String(path).replace(/\\/g, '/');
    var idx = normalized.lastIndexOf('/');
    return idx >= 0 ? normalized.slice(idx + 1) : normalized;
  }

  function appendCodeLine(bn, parent, row, padWidth, sharedIndent, highlightColumn) {
    var lineEl = createEl(bn, 'View', 0, row.highlight ? 'bake-err-codeline-hl' : 'bake-err-codeline');
    var numStr = String(row.line);
    while (numStr.length < padWidth) numStr = ' ' + numStr;
    var gutter = numStr + '  ';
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
      if (typeof bn.text === 'function') bn.text(copyAiLabelLeaf, 'Copied');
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
          if (typeof bn.text === 'function') bn.text(copyAiLabelLeaf, COPY_LABEL);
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
    if (key === 'syntax') return { label: 'Syntax error', kindClass: 'bake-err-kind-error' };
    if (key === 'failClosed') return { label: 'Fail-closed check', kindClass: 'bake-err-kind-warn' };
    if (key === 'build') return { label: 'Build error', kindClass: 'bake-err-kind-error' };
    if (key === 'hmr') return { label: 'Hot update error', kindClass: 'bake-err-kind-error' };
    if (key === 'unhandledRejection') return { label: 'Unhandled rejection', kindClass: 'bake-err-kind-error' };
    return { label: 'Runtime error', kindClass: 'bake-err-kind-error' };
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

    var dialog = createEl(bn, 'Modal', 9, 'bake-err-dialog');
    // A style scope: only OVERLAY_CSS styles the modal and it inherits nothing from the app, so
    // the app's CSS (a Preflight reset, a page font) cannot change it. Older hosts ignore this.
    if (typeof bn.attr === 'function') bn.attr(dialog, 'data-bake-style-scope', SHEET_KEY);
    var card = append(bn, dialog, createEl(bn, 'View', 0, 'bake-err-card'));

    // What kind of error, its rule, and whether the app behind survived, on one quiet line.
    var topbar = append(bn, card, createEl(bn, 'View', 0, 'bake-err-topbar'));
    append(bn, topbar, createTextBlock(bn, meta.kindClass, meta.label));
    var ruleId = active.ruleId || (singleItem ? payload.ruleId : undefined);
    if (ruleId) append(bn, topbar, createTextBlock(bn, 'bake-err-rule', String(ruleId)));
    append(bn, topbar, createEl(bn, 'View', 0, 'bake-err-spacer'));
    append(
      bn,
      topbar,
      appUnmounted
        ? createTextBlock(bn, 'bake-err-state-lost', 'App unmounted')
        : createTextBlock(bn, 'bake-err-state', 'App state kept'),
    );

    var head = append(bn, card, createEl(bn, 'View', 0, 'bake-err-head'));
    var titleText = active.title || (singleItem ? payload.title || payload.message : '') || 'Unexpected Error';
    append(bn, head, createTextBlock(bn, 'bake-err-title', titleText));
    var msgText = String((singleItem ? active.message || payload.message : active.message) || '');
    var redundantMsg = msgText && (msgText === titleText || titleText.slice(-msgText.length - 2) === ': ' + msgText);
    if (msgText && !redundantMsg) {
      append(bn, head, createTextBlock(bn, 'bake-err-msg', msgText));
    }

    // One tab per error when a build reports several.
    if (items.length > 1) {
      var tabs = append(bn, card, createEl(bn, 'View', 0, 'bake-err-tabs'));
      for (var t = 0; t < items.length; t++) {
        var it = items[t];
        var tabLabel = shortFileName(it.file || it.ruleId || 'error') + (it.line ? ':' + it.line : '');
        var tabBtn = createButton(bn, t === selectedIndex ? 'bake-err-tab-active' : 'bake-err-tab', tabLabel);
        append(bn, tabs, tabBtn.btn);
        if (typeof bn.handlers === 'function') bn.handlers(tabBtn.btn, HANDLER_PRESS);
        tabKeys.push(typeof bn.key === 'function' ? bn.key(tabBtn.btn) : 0);
      }
    }

    var scroll = append(bn, card, createEl(bn, 'ScrollView', 3, 'bake-err-scroll'));
    var body = append(bn, scroll, createEl(bn, 'View', 0, 'bake-err-body'));

    // The file (press it to open the editor) above the highlighted code.
    var cf = active.codeFrame || (singleItem ? payload.codeFrame : null);
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      var source = append(bn, body, createEl(bn, 'View', 0, 'bake-err-source'));
      var fileBtn = createEl(bn, 'View', 0, 'bake-err-codefile-btn');
      if (typeof bn.attr === 'function') bn.attr(fileBtn, 'role', 'button');
      append(bn, fileBtn, createTextBlock(bn, 'bake-err-codefile', cf.file + ':' + cf.line + ':' + cf.column));
      append(bn, source, fileBtn);
      openFileTarget = { file: cf.file, line: cf.line, column: cf.column };
      if (typeof bn.handlers === 'function') bn.handlers(fileBtn, HANDLER_PRESS);
      if (typeof bn.key === 'function') openFileKey = bn.key(fileBtn);

      var box = append(bn, source, createEl(bn, 'View', 0, 'bake-err-codebox'));
      var lastLineNum = cf.lines[cf.lines.length - 1] ? cf.lines[cf.lines.length - 1].line : cf.line;
      var padWidth = String(lastLineNum).length;
      var indent = computeSharedIndent(cf.lines);
      for (var i = 0; i < cf.lines.length; i++) {
        appendCodeLine(bn, box, cf.lines[i], padWidth, indent, cf.column || 0);
      }
    }

    // Only when the compiler or a fail-closed check supplied one.
    var hintText = active.hint || (items.length === 1 ? payload.hint : '');
    if (hintText) {
      var hintBox = append(bn, body, createEl(bn, 'View', 0, 'bake-err-hint'));
      append(bn, hintBox, createInlineSpan(bn, 'bake-err-hint-label', 'Hint: '));
      append(bn, hintBox, createInlineSpan(bn, 'bake-err-hint-text', String(hintText)));
    }

    // Source-mapped stack: the app's frames, with the rest folded away.
    var frames = Array.isArray(payload.frames) ? payload.frames : [];
    if (frames.length && (payload.kind !== 'build' || items.length === 1)) {
      var stack = append(bn, body, createEl(bn, 'View', 0, 'bake-err-stack'));
      append(bn, stack, createTextBlock(bn, 'bake-err-section', 'Stack'));
      var framesBox = append(bn, stack, createEl(bn, 'View', 0, 'bake-err-frames'));
      var appFrames = [];
      var otherFrames = [];
      for (var j = 0; j < frames.length; j++) {
        if (frames[j].isApp) appFrames.push(frames[j]);
        else otherFrames.push(frames[j]);
      }
      var visible = appFrames.length ? appFrames : frames;
      var shown = visible.slice(0, 10);
      if (appFrames.length && showInternalFrames) shown = shown.concat(otherFrames.slice(0, 10));
      for (var v = 0; v < shown.length; v++) {
        var f = shown[v];
        var fBox = append(bn, framesBox, createEl(bn, 'View', 0, 'bake-err-frame'));
        append(
          bn,
          fBox,
          createTextBlock(bn, f.isApp ? 'bake-err-fn-app' : 'bake-err-fn', f.functionName || '<anonymous>'),
        );
        append(bn, fBox, createTextBlock(bn, 'bake-err-loc', f.file + ':' + f.line + ':' + f.column));
      }
      if (appFrames.length && otherFrames.length) {
        var toggleLabel = showInternalFrames
          ? 'Hide internal frames'
          : 'Show ' + otherFrames.length + ' internal frame' + (otherFrames.length === 1 ? '' : 's');
        var toggleBtn = createButton(bn, 'bake-err-toggle-frames', toggleLabel).btn;
        append(bn, stack, toggleBtn);
        if (typeof bn.handlers === 'function') bn.handlers(toggleBtn, HANDLER_PRESS);
        if (typeof bn.key === 'function') toggleFramesKey = bn.key(toggleBtn);
      }
    } else if (payload.rawStack) {
      var raw = append(bn, body, createEl(bn, 'View', 0, 'bake-err-stack'));
      append(bn, raw, createTextBlock(bn, 'bake-err-section', 'Stack'));
      append(bn, raw, createTextBlock(bn, 'bake-err-rawstack', String(payload.rawStack).slice(0, 2000)));
    }

    var dock = append(bn, card, createEl(bn, 'View', 0, 'bake-err-dock'));
    var copyAi = createButton(bn, 'bake-err-btn', COPY_LABEL);
    var reload = createButton(bn, 'bake-err-btn-sep', 'Reload');
    var dismiss = createButton(bn, 'bake-err-btn-sep', 'Dismiss');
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
