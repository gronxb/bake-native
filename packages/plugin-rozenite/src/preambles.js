// Dev-only Rozenite runtime preambles (ES5-safe for Hermes + clean browser ESM/IIFE for web).
// Never included in production `bake build` bundles.

/** Native (Hermes) dev preamble installing FuseboxReactDevToolsDispatcher on globalThis. */
export function renderNativeRozenitePreamble() {
  return `(function (global) {
  'use strict';
  if (global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ || global.__bakeBaking || global.__bakeBakePreview) return;
  var BINDING_NAME = '__CHROME_DEVTOOLS_FRONTEND_BINDING__';
  if (typeof global.window === 'undefined') {
    global.window = global;
  }
  function createEventScope() {
    var listeners = new Set();
    return {
      addEventListener: function (fn) { listeners.add(fn); },
      removeEventListener: function (fn) { listeners.delete(fn); },
      emit: function (val) {
        listeners.forEach(function (fn) {
          try { fn(val); } catch (_e) {}
        });
      },
    };
  }
  if (typeof global[BINDING_NAME] !== 'function') {
    global[BINDING_NAME] = function (payload) {
      if (global.__bakeDevBridge && typeof global.__bakeDevBridge.emitBinding === 'function') {
        global.__bakeDevBridge.emitBinding(BINDING_NAME, String(payload));
      }
    };
  }
  var domainMap = new Map();
  var onDomainInitialization = createEventScope();
  function createDomain(name) {
    var onMessage = createEventScope();
    return {
      name: name,
      onMessage: onMessage,
      sendMessage: function (message) {
        var serialized = JSON.stringify({ domain: name, message: message });
        var binding = global[BINDING_NAME];
        if (typeof binding === 'function') binding(serialized);
      },
      close: function () { domainMap.delete(name); },
    };
  }
  global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ = {
    BINDING_NAME: BINDING_NAME,
    onDomainInitialization: onDomainInitialization,
    initializeDomain: function (name) {
      var domain = domainMap.get(name);
      if (!domain) {
        domain = createDomain(name);
        domainMap.set(name, domain);
      }
      onDomainInitialization.emit(domain);
      return domain;
    },
    sendMessage: function (name, serialized) {
      var domain = domainMap.get(name);
      if (!domain) return;
      var parsed = serialized;
      if (typeof serialized === 'string') {
        try { parsed = JSON.parse(serialized); } catch (_e) {}
      }
      domain.onMessage.emit(parsed);
    },
  };
})(globalThis);`;
}

/** Web dev preamble installing `__ROZENITE_WEB__` and FuseboxReactDevToolsDispatcher on window. */
export function renderWebRozenitePreamble() {
  return `(function () {
  if (window.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__) return;
  window.__ROZENITE_WEB__ = true;
  const BINDING_NAME = '__CHROME_DEVTOOLS_FRONTEND_BINDING__';
  if (typeof window[BINDING_NAME] !== 'function') {
    window[BINDING_NAME] = (payload) => {
      if (typeof window.__bakeDevEmitBinding === 'function') {
        window.__bakeDevEmitBinding(BINDING_NAME, String(payload));
      }
    };
  }
  class EventScope {
    constructor() { this._l = new Set(); }
    addEventListener(fn) { this._l.add(fn); }
    removeEventListener(fn) { this._l.delete(fn); }
    emit(v) { for (const fn of [...this._l]) try { fn(v); } catch {} }
  }
  class Domain {
    constructor(name) { this.name = name; this.onMessage = new EventScope(); }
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
})();`;
}
