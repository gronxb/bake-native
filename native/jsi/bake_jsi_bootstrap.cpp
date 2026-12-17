#include "bake_jsi_internal.h"
#include "bake_url_bootstrap.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

extern "C" {
struct BakeUrl;
BakeUrl *bake_url_parse(const uint8_t *input, size_t input_len,
                        const uint8_t *base, size_t base_len, uint8_t has_base);
void bake_url_free(BakeUrl *url);
size_t bake_url_get(const BakeUrl *url, uint32_t part, uint8_t *out_buf, size_t out_cap);
uint8_t bake_url_set(BakeUrl *url, uint32_t part, const uint8_t *val, size_t val_len);
size_t bake_url_form_parse(const uint8_t *input, size_t input_len, uint8_t *out_buf, size_t out_cap);
size_t bake_url_form_encode(const uint8_t *buf, size_t buf_len, uint8_t *out_buf, size_t out_cap);
}

namespace bake::detail {

namespace jsi = facebook::jsi;

namespace {

class BakeUrlState final : public jsi::NativeState {
public:
  explicit BakeUrlState(BakeUrl *url) : url_(url) {}
  ~BakeUrlState() override {
    if (url_ != nullptr) {
      bake_url_free(url_);
      url_ = nullptr;
    }
  }
  BakeUrl *url() const { return url_; }

private:
  BakeUrl *url_;
};

inline BakeUrl *unwrapUrl(jsi::Runtime &rt, const jsi::Value &val) {
  if (!val.isObject()) return nullptr;
  jsi::Object obj = val.getObject(rt);
  if (!obj.hasNativeState<BakeUrlState>(rt)) return nullptr;
  auto state = obj.getNativeState<BakeUrlState>(rt);
  return state ? state->url() : nullptr;
}

} // namespace

void installUrlBindings(jsi::Runtime &rt, jsi::Object &bnObj) {
  // WHATWG URL & form_urlencoded JSI primitives backed by Rust `url` crate (servo/rust-url)
  bnObj.setProperty(
      rt,
      "urlParse",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "urlParse"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value::null();
            std::string input = args[0].isString() ? args[0].getString(rt).utf8(rt) : args[0].toString(rt).utf8(rt);
            bool has_base = count >= 2 && !args[1].isUndefined();
            std::string base;
            if (has_base) {
              base = args[1].isString() ? args[1].getString(rt).utf8(rt) : args[1].toString(rt).utf8(rt);
            }
            BakeUrl *u = bake_url_parse(
                reinterpret_cast<const uint8_t *>(input.data()),
                input.size(),
                has_base ? reinterpret_cast<const uint8_t *>(base.data()) : nullptr,
                base.size(),
                has_base ? 1 : 0);
            if (!u) return jsi::Value::null();
            jsi::Object handle(rt);
            handle.setNativeState(rt, std::make_shared<BakeUrlState>(u));
            return handle;
          }));

  bnObj.setProperty(
      rt,
      "urlGet",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "urlGet"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::String::createFromAscii(rt, "");
            BakeUrl *u = unwrapUrl(rt, args[0]);
            if (!u) return jsi::String::createFromAscii(rt, "");
            uint32_t part = static_cast<uint32_t>(args[1].getNumber());
            uint8_t stack_buf[512];
            size_t need = bake_url_get(u, part, stack_buf, sizeof(stack_buf));
            if (need == 0) return jsi::String::createFromAscii(rt, "");
            if (need <= sizeof(stack_buf)) {
              return jsi::String::createFromUtf8(rt, stack_buf, need);
            }
            std::vector<uint8_t> big(need);
            bake_url_get(u, part, big.data(), big.size());
            return jsi::String::createFromUtf8(rt, big.data(), need);
          }));

  bnObj.setProperty(
      rt,
      "urlSet",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "urlSet"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3) return jsi::Value(false);
            BakeUrl *u = unwrapUrl(rt, args[0]);
            if (!u) return jsi::Value(false);
            uint32_t part = static_cast<uint32_t>(args[1].getNumber());
            std::string val = args[2].isString() ? args[2].getString(rt).utf8(rt) : args[2].toString(rt).utf8(rt);
            uint8_t ok = bake_url_set(u, part, reinterpret_cast<const uint8_t *>(val.data()), val.size());
            return jsi::Value(ok != 0);
          }));

  bnObj.setProperty(
      rt,
      "formParse",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "formParse"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string input = (count >= 1 && !args[0].isUndefined())
                                    ? (args[0].isString() ? args[0].getString(rt).utf8(rt) : args[0].toString(rt).utf8(rt))
                                    : std::string();
            uint8_t stack_buf[1024];
            size_t need = bake_url_form_parse(
                reinterpret_cast<const uint8_t *>(input.data()), input.size(), stack_buf, sizeof(stack_buf));
            std::vector<uint8_t> heap_buf;
            const uint8_t *ptr = stack_buf;
            if (need > sizeof(stack_buf)) {
              heap_buf.resize(need);
              bake_url_form_parse(
                  reinterpret_cast<const uint8_t *>(input.data()), input.size(), heap_buf.data(), heap_buf.size());
              ptr = heap_buf.data();
            }
            auto pairs = jsi_core::unpackFormPairs(ptr, need);
            jsi::Array out(rt, pairs.size());
            for (size_t i = 0; i < pairs.size(); ++i) {
              jsi::Array pair(rt, 2);
              pair.setValueAtIndex(
                  rt,
                  0,
                  jsi::String::createFromUtf8(
                      rt, reinterpret_cast<const uint8_t *>(pairs[i].first.data()), pairs[i].first.size()));
              pair.setValueAtIndex(
                  rt,
                  1,
                  jsi::String::createFromUtf8(
                      rt, reinterpret_cast<const uint8_t *>(pairs[i].second.data()), pairs[i].second.size()));
              out.setValueAtIndex(rt, i, std::move(pair));
            }
            return out;
          }));

  bnObj.setProperty(
      rt,
      "formEncode",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "formEncode"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isObject() || !args[0].getObject(rt).isArray(rt)) {
              return jsi::String::createFromAscii(rt, "");
            }
            jsi::Array list = args[0].getObject(rt).asArray(rt);
            size_t n = list.size(rt);
            if (n == 0) return jsi::String::createFromAscii(rt, "");
            std::vector<std::pair<std::string, std::string>> pairs;
            pairs.reserve(n);
            for (size_t i = 0; i < n; ++i) {
              jsi::Value item = list.getValueAtIndex(rt, i);
              if (!item.isObject() || !item.getObject(rt).isArray(rt)) continue;
              jsi::Array pair = item.getObject(rt).asArray(rt);
              std::string k = pair.size(rt) > 0 ? pair.getValueAtIndex(rt, 0).toString(rt).utf8(rt) : std::string();
              std::string v = pair.size(rt) > 1 ? pair.getValueAtIndex(rt, 1).toString(rt).utf8(rt) : std::string();
              pairs.emplace_back(std::move(k), std::move(v));
            }
            std::vector<uint8_t> packed = jsi_core::packFormPairs(pairs);
            uint8_t stack_buf[1024];
            size_t need = bake_url_form_encode(packed.data(), packed.size(), stack_buf, sizeof(stack_buf));
            if (need == 0) return jsi::String::createFromAscii(rt, "");
            if (need <= sizeof(stack_buf)) {
              return jsi::String::createFromUtf8(rt, stack_buf, need);
            }
            std::vector<uint8_t> big(need);
            bake_url_form_encode(packed.data(), packed.size(), big.data(), big.size());
            return jsi::String::createFromUtf8(rt, big.data(), need);
          }));
}

void installWebBootstrap(jsi::Runtime &rt) {
  // Bootstrap standard Web globals (DOMException, AbortSignal/AbortController, Rust-backed
  // URL/URLSearchParams, queueMicrotask fallback, minimal fetch, native Proxy, host event bus).
  // Split across std::string chunks to stay well under MSVC's 16,380-byte literal limit (C2026).
  std::string bootstrap_js = std::string(R"JS(
    (function(g) {
      var def = function(name, value) {
        if (typeof g[name] === 'undefined') {
          Object.defineProperty(g, name, { value: value, writable: true, configurable: true, enumerable: false });
        }
      };

      var hasOwn = Object.prototype.hasOwnProperty;

      if (typeof g.queueMicrotask !== 'function') {
        var resolvedPromise = Promise.resolve();
        var promiseThen = Promise.prototype.then;
        g.queueMicrotask = function queueMicrotask(fn) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'queueMicrotask': 1 argument required, but only 0 present.");
          }
          if (typeof fn !== 'function') {
            throw new TypeError("Failed to execute 'queueMicrotask': parameter 1 is not of type 'Function'.");
          }
          promiseThen.call(resolvedPromise, function() {
            try { fn(); } catch (e) { console.error('Uncaught', e && e.stack ? e.stack : String(e)); }
          });
        };
      }

      if (typeof g.DOMException === 'undefined') {
        var DE = Symbol('bake.domex');
        var DOM_CODES = Object.assign(Object.create(null), {
          IndexSizeError: 1, HierarchyRequestError: 3, WrongDocumentError: 4, InvalidCharacterError: 5,
          NoModificationAllowedError: 7, NotFoundError: 8, NotSupportedError: 9, InUseAttributeError: 10,
          InvalidStateError: 11, SyntaxError: 12, InvalidModificationError: 13, NamespaceError: 14,
          InvalidAccessError: 15, TypeMismatchError: 17, SecurityError: 18, NetworkError: 19,
          AbortError: 20, URLMismatchError: 21, QuotaExceededError: 22, TimeoutError: 23,
          InvalidNodeTypeError: 24, DataCloneError: 25
        });
        var DOM_CONSTS = [
          ['INDEX_SIZE_ERR', 1], ['DOMSTRING_SIZE_ERR', 2], ['HIERARCHY_REQUEST_ERR', 3],
          ['WRONG_DOCUMENT_ERR', 4], ['INVALID_CHARACTER_ERR', 5], ['NO_DATA_ALLOWED_ERR', 6],
          ['NO_MODIFICATION_ALLOWED_ERR', 7], ['NOT_FOUND_ERR', 8], ['NOT_SUPPORTED_ERR', 9],
          ['INUSE_ATTRIBUTE_ERR', 10], ['INVALID_STATE_ERR', 11], ['SYNTAX_ERR', 12],
          ['INVALID_MODIFICATION_ERR', 13], ['NAMESPACE_ERR', 14], ['INVALID_ACCESS_ERR', 15],
          ['VALIDATION_ERR', 16], ['TYPE_MISMATCH_ERR', 17], ['SECURITY_ERR', 18],
          ['NETWORK_ERR', 19], ['ABORT_ERR', 20], ['URL_MISMATCH_ERR', 21],
          ['QUOTA_EXCEEDED_ERR', 22], ['TIMEOUT_ERR', 23], ['INVALID_NODE_TYPE_ERR', 24],
          ['DATA_CLONE_ERR', 25]
        ];
        var getDeState = function(self) {
          if (self == null || typeof self !== 'object' || !hasOwn.call(self, DE)) {
            throw new TypeError('Illegal invocation');
          }
          return self[DE];
        };
        class DOMException extends Error {
          constructor(message = '', name = 'Error') {
            var msg = `${message}`;
            var errName = 'Error';
            var hasCause = false;
            var cause;
            if (name !== null && typeof name === 'object') {
              errName = name.name === undefined ? 'Error' : `${name.name}`;
              if ('cause' in name) {
                hasCause = true;
                cause = name.cause;
              }
            } else {
              errName = `${name}`;
            }
            super();
            Object.defineProperty(this, DE, {
              value: { message: msg, name: errName },
              writable: false,
              enumerable: false,
              configurable: false
            });
            if (hasCause) {
              Object.defineProperty(this, 'cause', {
                value: cause,
                writable: true,
                enumerable: false,
                configurable: true
              });
            }
          }
        }
        Object.defineProperties(DOMException.prototype, {
          name: { get: function() { return getDeState(this).name; }, enumerable: true, configurable: true },
          message: { get: function() { return getDeState(this).message; }, enumerable: true, configurable: true },
          code: { get: function() { return DOM_CODES[getDeState(this).name] || 0; }, enumerable: true, configurable: true }
        });
        for (var ci = 0; ci < DOM_CONSTS.length; ci++) {
          var cd = { value: DOM_CONSTS[ci][1], enumerable: true, writable: false, configurable: false };
          Object.defineProperty(DOMException, DOM_CONSTS[ci][0], cd);
          Object.defineProperty(DOMException.prototype, DOM_CONSTS[ci][0], cd);
        }
        Object.defineProperty(DOMException.prototype, Symbol.toStringTag, { value: 'DOMException', configurable: true });
        def('DOMException', DOMException);
      }

      if (typeof g.AbortSignal === 'undefined' && typeof g.AbortController === 'undefined') {
        var AS = Symbol('bake.abort');
        var KEY = Symbol('AbortSignal');
        function signalAbort(signal, reason) {
          var s = signal[AS];
          if (s.aborted) return;
          s.aborted = true;
          s.reason = reason === undefined
            ? new g.DOMException('signal is aborted without reason', 'AbortError')
            : reason;
          var algos = Array.from(s.algorithms);
          s.algorithms.clear();
          for (var i = 0; i < algos.length; i++) algos[i]();
          signal.dispatchEvent({
            type: 'abort', target: signal, currentTarget: signal,
            bubbles: false, cancelable: false, isTrusted: true, defaultPrevented: false
          });
        }
        class AbortSignal {
          constructor(key) {
            if (key !== KEY) throw new TypeError('Illegal constructor');
            this[AS] = { aborted: false, reason: undefined, listeners: [], algorithms: new Set(), onabort: null };
          }
          get aborted() { return this[AS].aborted; }
          get reason() { return this[AS].reason; }
          get onabort() { return this[AS].onabort; }
          set onabort(fn) { this[AS].onabort = typeof fn === 'function' ? fn : null; }
          throwIfAborted() { if (this[AS].aborted) throw this[AS].reason; }
          addEventListener(type, listener, options) {
            if (type !== 'abort' || listener == null) return;
            var once = typeof options === 'object' && options !== null && !!options.once;
            var list = this[AS].listeners;
            for (var i = 0; i < list.length; i++) if (list[i].fn === listener) return;
            list.push({ fn: listener, once: once });
          }
          removeEventListener(type, listener) {
            if (type !== 'abort') return;
            this[AS].listeners = this[AS].listeners.filter(function(l) { return l.fn !== listener; });
          }
          dispatchEvent(event) {
            var s = this[AS];
            var self = this;
            var call = function(fn) {
              try {
                if (typeof fn === 'function') fn.call(self, event);
                else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(event);
              } catch (e) {
                if (g.console) g.console.error(e && e.stack ? e.stack : String(e));
              }
            };
            if (event && event.type === 'abort' && s.onabort) call(s.onabort);
            var snap = s.listeners.slice();
            for (var i = 0; i < snap.length; i++) {
              if (!event || event.type !== 'abort') continue;
              if (snap[i].once) this.removeEventListener('abort', snap[i].fn);
              call(snap[i].fn);
            }
            return true;
          }
          static abort(reason) {
            var s = new AbortSignal(KEY);
            signalAbort(s, reason);
            return s;
          }
          static timeout(ms) {
            ms = Number(ms);
            if (!(ms >= 0) || ms > Number.MAX_SAFE_INTEGER) {
              throw new TypeError("Failed to execute 'timeout' on 'AbortSignal': Value is outside the 'unsigned long long' value range.");
            }
            var s = new AbortSignal(KEY);
            g.setTimeout(function() { signalAbort(s, new g.DOMException('signal timed out', 'TimeoutError')); }, ms);
            return s;
          }
          static any(signals) {
            var s = new AbortSignal(KEY);
            var list = Array.from(signals);
            for (var i = 0; i < list.length; i++) {
              var t = list[i];
              if (!(t instanceof AbortSignal)) {
                throw new TypeError("Failed to execute 'any' on 'AbortSignal': Failed to convert value to 'AbortSignal'.");
              }
              if (t.aborted) { signalAbort(s, t.reason); return s; }
            }
            for (var j = 0; j < list.length; j++) {
              (function(src) { src[AS].algorithms.add(function() { signalAbort(s, src.reason); }); })(list[j]);
            }
            return s;
          }
        }
        Object.defineProperty(AbortSignal.prototype, Symbol.toStringTag, { value: 'AbortSignal' });
        class AbortController {
          constructor() { this[AS] = new AbortSignal(KEY); }
          get signal() { return this[AS]; }
          abort(reason) { signalAbort(this[AS], reason); }
        }
        Object.defineProperty(AbortController.prototype, Symbol.toStringTag, { value: 'AbortController' });
        def('AbortSignal', AbortSignal);
        def('AbortController', AbortController);
      }
  )JS") + makeUrlBootstrapJs("globalThis.__bn", /*delete_api_after_install=*/false) + R"JS(
      if (typeof g.fetch !== 'function') {
        g.fetch = function(url, init) {
          init = init || {};
          if (init.signal && init.signal.aborted) {
            return Promise.reject(init.signal.reason || new g.DOMException('The operation was aborted.', 'AbortError'));
          }
          var method = init.method ? String(init.method).toUpperCase() : 'GET';
          var headers = (init.headers && typeof init.headers === 'object') ? init.headers : {};
          var body = init.body != null ? String(init.body) : '';
          return __bn.fetchStart(String(url), method, headers, body).then(function(res) {
            return {
              status: res.status,
              ok: res.status >= 200 && res.status < 300,
              headers: res.headers || {},
              text: function() { return Promise.resolve(res.body || ''); },
              json: function() { return Promise.resolve(JSON.parse(res.body || 'null')); },
            };
          });
        };
      }

      if (typeof g.native === 'undefined') {
        var isNativeKey = function(k) {
          return typeof k === 'string' && k !== 'then' && k !== 'toJSON' && k !== '$$typeof';
        };
        var viewCache = {};
        var viewsProxy = new Proxy({}, {
          has: function(_, viewName) { return isNativeKey(viewName); },
          getOwnPropertyDescriptor: function(_, viewName) {
            return isNativeKey(viewName) ? { configurable: true, enumerable: true, writable: true, value: undefined } : undefined;
          },
          get: function(_, viewName) {
            if (!isNativeKey(viewName)) return undefined;
            if (!viewCache[viewName]) {
              viewCache[viewName] = new Proxy({}, {
                has: function(__, cmdName) { return isNativeKey(cmdName); },
                getOwnPropertyDescriptor: function(__, cmdName) {
                  return isNativeKey(cmdName) ? { configurable: true, enumerable: true, writable: true, value: undefined } : undefined;
                },
                get: function(__, cmdName) {
                  if (!isNativeKey(cmdName)) return undefined;
                  return function(nodeOrKey) {
                    var rest = Array.prototype.slice.call(arguments, 1);
                    return __bn.invokeViewCommand(nodeOrKey, viewName, cmdName, rest);
                  };
                }
              });
            }
            return viewCache[viewName];
          }
        });
        var asyncModules = {
          Clipboard: { writeText: 1, readText: 1 },
          Linking: { getInitialURL: 1, canOpenURL: 1, openURL: 1, openSettings: 1, openNotificationSettings: 1 },
          Share: { share: 1 }
        };
        var modCache = {};
        g.native = new Proxy({ $views: viewsProxy }, {
          has: function(target, modName) {
            return modName === '$views' || isNativeKey(modName);
          },
          getOwnPropertyDescriptor: function(_, modName) {
            return (modName === '$views' || isNativeKey(modName))
              ? { configurable: true, enumerable: true, writable: true, value: undefined }
              : undefined;
          },
          get: function(target, modName) {
            if (modName === '$views') return target.$views;
            if (!isNativeKey(modName)) return undefined;
            if (!modCache[modName]) {
              var modAsync = asyncModules[modName] || null;
              modCache[modName] = new Proxy({}, {
                has: function(__, methodName) { return isNativeKey(methodName); },
                getOwnPropertyDescriptor: function(__, methodName) {
                  return isNativeKey(methodName) ? { configurable: true, enumerable: true, writable: true, value: undefined } : undefined;
                },
                get: function(__, methodName) {
                  if (!isNativeKey(methodName)) return undefined;
                  var isAsync = !!(modAsync && modAsync[methodName]);
                  return function() {
                    var args = Array.prototype.slice.call(arguments);
                    if (isAsync) {
                      try {
                        return Promise.resolve(__bn.invokeModule(modName, methodName, args));
                      } catch (err) {
                        return Promise.reject(err);
                      }
                    }
                    return __bn.invokeModule(modName, methodName, args);
                  };
                }
              });
            }
            return modCache[modName];
          }
        });
      }

      if (typeof g.__bnHostListeners === 'undefined') {
        g.__bnHostListeners = Object.create(null);
        g.__bnHostEvent = function(name, payload) {
          var list = g.__bnHostListeners[name];
          if (!list || !list.length) return;
          for (var i = 0; i < list.length; i++) list[i](payload);
        };
      }
    })(globalThis);
  )JS";
  rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(bootstrap_js)), "bake_bootstrap.js");
  rt.drainMicrotasks();
}

} // namespace bake::detail
