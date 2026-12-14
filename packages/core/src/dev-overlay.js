// Native `bake dev` error modal overlay (never in `bake build` bundles).
// Runs inside Hermes right after `hmr-runtime.js` and before `host-runtime.js`.
//
// Responsibilities:
//   1. Renders a scrollable, interactive top-layer native modal via Signal Engine (`__bn`)
//      displaying source-mapped stack traces, highlighted code frames, and Dismiss / Reload actions.
//   2. Installs `globalThis.__bakeReportError` (automatically consumed by `host-runtime.js` for
//      render errors and `HermesInternal.enablePromiseRejectionTracker`) and `__bakeReportHmrError`
//      (called by `hmr-runtime.js` before rolling back a failed HMR patch).
//   3. Emits structured `\u0001bake:dev <json>` protocol lines so `bake dev` symbolicates raw
//      Hermes stacks against `app.js` / `patch.js` source maps and pushes the upgraded payload back.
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
    '  box-sizing: border-box; margin: 0; border: none;',
    '  padding-top: calc(env(safe-area-inset-top, 0px) + 12px);',
    '  padding-right: calc(env(safe-area-inset-right, 0px) + 12px);',
    '  padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);',
    '  padding-left: calc(env(safe-area-inset-left, 0px) + 12px);',
    '  background-color: rgba(10, 10, 14, 0.94);',
    '  display: flex; flex-direction: column;',
    '}',
    '.bake-err-card {',
    '  display: flex; flex-direction: column; flex: 1; min-height: 0;',
    '  background-color: #16161b; border: 1px solid #4c1d24;',
    '  border-top-width: 4px; border-top-color: #ef4444;',
    '  border-radius: 10px; overflow: hidden;',
    '}',
    '.bake-err-head {',
    '  display: flex; flex-direction: row; align-items: center; flex-shrink: 0;',
    '  justify-content: space-between; padding: 12px 14px;',
    '  background-color: #211317; border-bottom: 1px solid #3b1d24;',
    '}',
    '.bake-err-badge-row { display: flex; flex-direction: row; align-items: center; gap: 8px; }',
    '.bake-err-badge {',
    '  background-color: #ef4444; color: #ffffff;',
    '  font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 5px;',
    '}',
    '.bake-err-meta { color: #a1a1aa; font-size: 12px; }',
    '.bake-err-actions { display: flex; flex-direction: row; gap: 8px; flex-shrink: 0; }',
    '.bake-err-btn {',
    '  display: flex; align-items: center; justify-content: center;',
    '  background-color: #27272a; color: #f4f4f5; border: 1px solid #3f3f46;',
    '  border-radius: 6px; padding: 6px 10px; font-size: 12px; font-weight: 600;',
    '}',
    '.bake-err-btn-reload {',
    '  display: flex; align-items: center; justify-content: center;',
    '  background-color: #dc2626; color: #ffffff; border: 1px solid #ef4444;',
    '  border-radius: 6px; padding: 6px 10px; font-size: 12px; font-weight: 600;',
    '}',
    '.bake-err-scroll {',
    '  display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto;',
    '}',
    '.bake-err-body {',
    '  display: flex; flex-direction: column; padding: 14px; gap: 12px;',
    '}',
    '.bake-err-title { color: #fca5a5; font-size: 15px; font-weight: 700; overflow-wrap: break-word; }',
    '.bake-err-msg {',
    '  color: #e4e4e7; font-size: 12px; padding: 10px; overflow-wrap: break-word;',
    '  background-color: #111115; border: 1px solid #27272a; border-radius: 6px;',
    '}',
    '.bake-err-section { color: #a1a1aa; font-size: 11px; font-weight: 700; }',
    '.bake-err-codebox {',
    '  display: flex; flex-direction: column;',
    '  background-color: #0c0c10; border: 1px solid #27272a; border-radius: 6px;',
    '  padding: 8px 10px; gap: 2px;',
    '}',
    '.bake-err-codefile { color: #f87171; font-size: 12px; font-weight: 600; margin-bottom: 4px; overflow-wrap: break-word; }',
    '.bake-err-codeline { color: #d4d4d8; font-size: 11px; overflow-wrap: break-word; }',
    '.bake-err-codeline-hl {',
    '  color: #ffffff; background-color: rgba(239, 68, 68, 0.22);',
    '  font-size: 11px; font-weight: 700; overflow-wrap: break-word;',
    '}',
    '.bake-err-frame {',
    '  display: flex; flex-direction: column; gap: 2px;',
    '  padding: 7px 10px; background-color: #18181d;',
    '  border: 1px solid #27272a; border-radius: 6px;',
    '}',
    '.bake-err-frame-app {',
    '  display: flex; flex-direction: column; gap: 2px;',
    '  padding: 7px 10px; background-color: #20191c;',
    '  border: 1px solid #3f2228; border-left-width: 3px; border-left-color: #ef4444;',
    '  border-radius: 6px;',
    '}',
    '.bake-err-fn { color: #f4f4f5; font-size: 12px; font-weight: 600; overflow-wrap: break-word; }',
    '.bake-err-loc { color: #93c5fd; font-size: 11px; overflow-wrap: break-word; }',
    '.bake-err-foot {',
    '  flex-shrink: 0; padding: 10px 14px; background-color: #111115;',
    '  border-top: 1px solid #27272a; color: #71717a; font-size: 11px;',
    '}',
  ].join('\n');

  var currentPayload = null;
  var dialogNode = null;
  var dismissKey = 0;
  var reloadKey = 0;
  var sheetInstalled = false;
  var wrappedDispatch = null;
  var tagCache = null;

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
    var node = createEl(bn, 'Text', 1, className, text);
    if (typeof bn.attr === 'function') bn.attr(node, 'data-bake-text', '1');
    return node;
  }

  function createButton(bn, className, label) {
    // Tag::Button has VIEW_KIND_VIEW in bake-core, so its label must be a child Tag::Text node.
    var btn = createEl(bn, 'button', 53, className);
    append(bn, btn, createTextBlock(bn, '', label));
    return btn;
  }

  function append(bn, parent, child) {
    bn.insert(parent, child, null);
    return child;
  }

  function ensureDispatchHook() {
    if (wrappedDispatch && global.__bnDispatch === wrappedDispatch) return;
    var existing = typeof global.__bnDispatch === 'function' ? global.__bnDispatch : null;
    wrappedDispatch = function (key, type, payload, extra) {
      if (dialogNode && (type === 'click' || type === 'press')) {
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

    // Header
    var head = append(bn, card, createEl(bn, 'div', 11, 'bake-err-head'));
    var badgeRow = append(bn, head, createEl(bn, 'div', 11, 'bake-err-badge-row'));
    append(bn, badgeRow, createTextBlock(bn, 'bake-err-badge', kindLabel(payload.kind)));
    var metaParts = [];
    if (payload.target) metaParts.push(String(payload.target));
    if (payload.build) metaParts.push('build #' + payload.build);
    if (metaParts.length) {
      append(bn, badgeRow, createTextBlock(bn, 'bake-err-meta', metaParts.join(' · ')));
    }

    var actions = append(bn, head, createEl(bn, 'div', 11, 'bake-err-actions'));
    var reloadBtn = append(bn, actions, createButton(bn, 'bake-err-btn-reload', 'Reload'));
    var dismissBtn = append(bn, actions, createButton(bn, 'bake-err-btn', 'Dismiss'));
    if (typeof bn.handlers === 'function') {
      bn.handlers(reloadBtn, HANDLER_PRESS);
      bn.handlers(dismissBtn, HANDLER_PRESS);
    }
    if (typeof bn.key === 'function') {
      reloadKey = bn.key(reloadBtn);
      dismissKey = bn.key(dismissBtn);
    }

    // Body (scrollable)
    var scroll = append(bn, card, createEl(bn, 'ScrollView', 3, 'bake-err-scroll'));
    var body = append(bn, scroll, createEl(bn, 'div', 11, 'bake-err-body'));
    var titleText = payload.title || payload.message || 'Unexpected Error';
    append(bn, body, createTextBlock(bn, 'bake-err-title', titleText));

    if (payload.message && payload.message !== titleText) {
      append(bn, body, createTextBlock(bn, 'bake-err-msg', payload.message));
    }

    // Code frame
    var cf = payload.codeFrame;
    if (cf && Array.isArray(cf.lines) && cf.lines.length) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'SOURCE CODE'));
      var box = append(bn, body, createEl(bn, 'div', 11, 'bake-err-codebox'));
      append(bn, box, createTextBlock(bn, 'bake-err-codefile', cf.file + ':' + cf.line + ':' + cf.column));
      for (var i = 0; i < cf.lines.length; i++) {
        var row = cf.lines[i];
        var prefix = (row.highlight ? '> ' : '  ') + String(row.line) + ' | ';
        append(
          bn,
          box,
          createTextBlock(bn, row.highlight ? 'bake-err-codeline-hl' : 'bake-err-codeline', prefix + row.text),
        );
      }
    }

    // Stack frames
    var frames = Array.isArray(payload.frames) ? payload.frames : [];
    if (frames.length) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'STACK TRACE (SOURCE-MAPPED)'));
      var limit = Math.min(frames.length, 14);
      for (var j = 0; j < limit; j++) {
        var f = frames[j];
        var fBox = append(bn, body, createEl(bn, 'div', 11, f.isApp ? 'bake-err-frame-app' : 'bake-err-frame'));
        append(bn, fBox, createTextBlock(bn, 'bake-err-fn', f.functionName || '<anonymous>'));
        append(bn, fBox, createTextBlock(bn, 'bake-err-loc', f.file + ':' + f.line + ':' + f.column));
      }
    } else if (payload.rawStack) {
      append(bn, body, createTextBlock(bn, 'bake-err-section', 'STACK TRACE'));
      append(bn, body, createTextBlock(bn, 'bake-err-msg', String(payload.rawStack).slice(0, 2000)));
    }

    // Footer
    append(bn, card, createTextBlock(bn, 'bake-err-foot', 'Save a fix to auto-dismiss · Terminal: [r] reload · [j] DevTools'));

    append(bn, bn.root(), dialog);
    if (typeof bn.showModal === 'function') bn.showModal(dialog);
    dialogNode = dialog;
    if (typeof bn.commit === 'function') bn.commit();
  }

  function reportRuntimeError(info) {
    if (!info) return;
    var kind = info.kind || 'runtime';
    var message = String(info.message || 'Unknown error');
    var name = String(info.name || (kind === 'unhandledRejection' ? 'UnhandledRejection' : 'Error'));
    var stack = String(info.stack || '');
    // Show immediately so the developer sees instant feedback; bake dev upgrades it with source maps.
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
    emitDevEvent: emitDevEvent,
  };

  global.__bakeDevOverlay = api;
  if (!global.__bakeReportError) {
    global.__bakeReportError = reportRuntimeError;
  }
  global.__bakeReportHmrError = reportHmrError;
})(globalThis);
