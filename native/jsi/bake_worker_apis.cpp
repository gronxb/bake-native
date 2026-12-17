#include "bake_worker_internal.h"
#include "bake_jsi_core.h"
#include "bake_url_bootstrap.h"

#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#if defined(__APPLE__)
#include <stdlib.h> // arc4random_buf
#elif defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <bcrypt.h>
#else
#include <sys/random.h>
#endif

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

namespace bake::worker_detail {

namespace jsi = facebook::jsi;

namespace {

void workerFillRandomBytes(uint8_t *buf, size_t len) {
  if (len == 0) return;
#if defined(__APPLE__)
  arc4random_buf(buf, len);
#elif defined(_WIN32)
  BCryptGenRandom(nullptr, buf, static_cast<ULONG>(len), BCRYPT_USE_SYSTEM_PREFERRED_RNG);
#else
  size_t off = 0;
  while (off < len) {
    ssize_t n = getrandom(buf + off, len - off, 0);
    if (n > 0) {
      off += static_cast<size_t>(n);
    } else if (n < 0 && errno == EINTR) {
      continue;
    } else {
      break;
    }
  }
#endif
}

class WorkerUrlState final : public jsi::NativeState {
public:
  explicit WorkerUrlState(BakeUrl *url) : url_(url) {}
  ~WorkerUrlState() override {
    if (url_) {
      bake_url_free(url_);
      url_ = nullptr;
    }
  }
  BakeUrl *url() const { return url_; }

private:
  BakeUrl *url_;
};

BakeUrl *unwrapWorkerUrl(jsi::Runtime &rt, const jsi::Value &val) {
  if (!val.isObject()) return nullptr;
  jsi::Object obj = val.getObject(rt);
  if (!obj.hasNativeState<WorkerUrlState>(rt)) return nullptr;
  auto st = obj.getNativeState<WorkerUrlState>(rt);
  return st ? st->url() : nullptr;
}

} // namespace

std::string workerValueToLogString(jsi::Runtime &rt, const jsi::Value &v) {
  if (v.isUndefined()) return "undefined";
  if (v.isNull()) return "null";
  if (v.isBool()) return v.getBool() ? "true" : "false";
  if (v.isNumber()) {
    char buf[64];
    std::snprintf(buf, sizeof(buf), "%.15g", v.getNumber());
    return buf;
  }
  if (v.isString()) return v.getString(rt).utf8(rt);
  try {
    return v.toString(rt).utf8(rt);
  } catch (...) {
    return "[object]";
  }
}

jsi::JSError makeWorkerTypeError(jsi::Runtime &rt, const std::string &msg) {
  jsi::Function ctor = rt.global().getPropertyAsFunction(rt, "TypeError");
  return jsi::JSError(rt, ctor.callAsConstructor(rt, jsi::String::createFromUtf8(rt, msg)));
}

jsi::JSError makeWorkerDOMException(jsi::Runtime &rt, const std::string &msg, const char *name) {
  jsi::Value domExVal = rt.global().getProperty(rt, "DOMException");
  if (domExVal.isObject() && domExVal.getObject(rt).isFunction(rt)) {
    jsi::Value err = domExVal.getObject(rt).getFunction(rt).callAsConstructor(
        rt, jsi::String::createFromUtf8(rt, msg), jsi::String::createFromAscii(rt, name));
    return jsi::JSError(rt, std::move(err));
  }
  return jsi::JSError(rt, msg);
}

void installWorkerUrlPrimitives(jsi::Runtime &rt, jsi::Object &bn) {
  bn.setProperty(
      rt,
      "urlParse",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "urlParse"),
          2,
          [](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value::null();
            std::string input = args[0].isString() ? args[0].getString(r).utf8(r) : args[0].toString(r).utf8(r);
            std::string base;
            uint8_t has_base = 0;
            if (count >= 2 && !args[1].isUndefined()) {
              base = args[1].isString() ? args[1].getString(r).utf8(r) : args[1].toString(r).utf8(r);
              has_base = 1;
            }
            BakeUrl *u = bake_url_parse(
                reinterpret_cast<const uint8_t *>(input.data()),
                input.size(),
                has_base ? reinterpret_cast<const uint8_t *>(base.data()) : nullptr,
                base.size(),
                has_base);
            if (!u) return jsi::Value::null();
            jsi::Object handle(r);
            handle.setNativeState(r, std::make_shared<WorkerUrlState>(u));
            return handle;
          }));
  bn.setProperty(
      rt,
      "urlGet",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "urlGet"),
          2,
          [](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[1].isNumber()) return jsi::String::createFromAscii(r, "");
            BakeUrl *u = unwrapWorkerUrl(r, args[0]);
            if (!u) return jsi::String::createFromAscii(r, "");
            uint32_t part = static_cast<uint32_t>(args[1].getNumber());
            size_t len = bake_url_get(u, part, nullptr, 0);
            if (len == 0) return jsi::String::createFromAscii(r, "");
            std::string out(len, '\0');
            bake_url_get(u, part, reinterpret_cast<uint8_t *>(&out[0]), len);
            return jsi::String::createFromUtf8(r, out);
          }));
  bn.setProperty(
      rt,
      "urlSet",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "urlSet"),
          3,
          [](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3 || !args[1].isNumber()) return jsi::Value(false);
            BakeUrl *u = unwrapWorkerUrl(r, args[0]);
            if (!u) return jsi::Value(false);
            uint32_t part = static_cast<uint32_t>(args[1].getNumber());
            std::string val = args[2].isString() ? args[2].getString(r).utf8(r) : args[2].toString(r).utf8(r);
            uint8_t ok = bake_url_set(u, part, reinterpret_cast<const uint8_t *>(val.data()), val.size());
            return jsi::Value(ok != 0);
          }));
  bn.setProperty(
      rt,
      "formParse",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "formParse"),
          1,
          [](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string input = (count >= 1 && !args[0].isUndefined())
                ? (args[0].isString() ? args[0].getString(r).utf8(r) : args[0].toString(r).utf8(r))
                : std::string();
            size_t needed = bake_url_form_parse(
                reinterpret_cast<const uint8_t *>(input.data()), input.size(), nullptr, 0);
            if (needed < 4) return jsi::Array(r, 0);
            std::vector<uint8_t> buf(needed);
            size_t written = bake_url_form_parse(
                reinterpret_cast<const uint8_t *>(input.data()), input.size(), buf.data(), buf.size());
            if (written < 4) return jsi::Array(r, 0);
            auto unpacked = jsi_core::unpackFormPairs(buf.data(), written);
            jsi::Array pairs(r, unpacked.size());
            for (size_t i = 0; i < unpacked.size(); ++i) {
              jsi::Array pair(r, 2);
              pair.setValueAtIndex(r, 0, jsi::String::createFromUtf8(r, unpacked[i].first));
              pair.setValueAtIndex(r, 1, jsi::String::createFromUtf8(r, unpacked[i].second));
              pairs.setValueAtIndex(r, i, std::move(pair));
            }
            return pairs;
          }));
  bn.setProperty(
      rt,
      "formEncode",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "formEncode"),
          1,
          [](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isObject() || !args[0].getObject(r).isArray(r)) {
              return jsi::String::createFromAscii(r, "");
            }
            jsi::Array pairs = args[0].getObject(r).getArray(r);
            size_t n = pairs.size(r);
            std::vector<std::pair<std::string, std::string>> entries;
            entries.reserve(n);
            for (size_t i = 0; i < n; ++i) {
              jsi::Array pair = pairs.getValueAtIndex(r, i).getObject(r).getArray(r);
              std::string k = pair.getValueAtIndex(r, 0).getString(r).utf8(r);
              std::string v = pair.getValueAtIndex(r, 1).getString(r).utf8(r);
              entries.emplace_back(std::move(k), std::move(v));
            }
            std::vector<uint8_t> in = jsi_core::packFormPairs(entries);
            size_t needed = bake_url_form_encode(in.data(), in.size(), nullptr, 0);
            if (needed == 0) return jsi::String::createFromAscii(r, "");
            std::string out(needed, '\0');
            bake_url_form_encode(in.data(), in.size(), reinterpret_cast<uint8_t *>(&out[0]), needed);
            return jsi::String::createFromUtf8(r, out);
          }));
}

void installWorkerCrypto(jsi::Runtime &rt) {
  jsi::Object global = rt.global();
  jsi::Object cryptoProto(rt);
  cryptoProto.setProperty(
      rt,
      "getRandomValues",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "getRandomValues"),
          1,
          [](jsi::Runtime &r, const jsi::Value &thisVal, const jsi::Value *args, size_t count) -> jsi::Value {
            jsi::Value gCrypto = r.global().getProperty(r, "crypto");
            if (!thisVal.isObject() || !gCrypto.isObject() ||
                !jsi::Object::strictEquals(r, thisVal.getObject(r), gCrypto.getObject(r))) {
              throw makeWorkerTypeError(r, "Illegal invocation");
            }
            if (count < 1) {
              throw makeWorkerTypeError(r, "Failed to execute 'getRandomValues' on 'Crypto': 1 argument required.");
            }
            jsi::Object abCtor = r.global().getPropertyAsObject(r, "ArrayBuffer");
            jsi::Value check = abCtor.getPropertyAsFunction(r, "isView").callWithThis(r, abCtor, args[0]);
            if (!check.isBool() || !check.getBool()) {
              throw makeWorkerTypeError(r, "Parameter 1 is not of type 'ArrayBufferView'.");
            }
            jsi::Object view = args[0].getObject(r);
            jsi::Value tagSym = r.global().getPropertyAsObject(r, "Symbol").getProperty(r, "toStringTag");
            std::string tag;
            if (tagSym.isSymbol()) {
              jsi::Value tv = view.getProperty(r, jsi::PropNameID::forSymbol(r, tagSym.getSymbol(r)));
              if (tv.isString()) tag = tv.getString(r).utf8(r);
            }
            if (!worker_core::isWorkerIntegerTypedArrayTag(tag)) {
              throw makeWorkerDOMException(r, "ArrayBufferView is not an integer array type.", "TypeMismatchError");
            }
            jsi::Value byteLenVal = view.getProperty(r, "byteLength");
            jsi::Value byteOffVal = view.getProperty(r, "byteOffset");
            jsi::Value bufVal = view.getProperty(r, "buffer");
            if (!byteLenVal.isNumber() || !byteOffVal.isNumber() ||
                !bufVal.isObject() || !bufVal.getObject(r).isArrayBuffer(r)) {
              throw makeWorkerTypeError(r, "Invalid ArrayBufferView.");
            }
            double byte_len_d = byteLenVal.getNumber();
            double byte_off_d = byteOffVal.getNumber();
            if (!std::isfinite(byte_len_d) || byte_len_d < 0.0 ||
                !std::isfinite(byte_off_d) || byte_off_d < 0.0) {
              throw makeWorkerDOMException(r, "ArrayBufferView has invalid bounds.", "InvalidStateError");
            }
            if (byte_len_d > 65536.0) {
              throw makeWorkerDOMException(r, "ArrayBufferView exceeds 65536 bytes.", "QuotaExceededError");
            }
            size_t byte_len = static_cast<size_t>(byte_len_d);
            if (byte_len > 0) {
              jsi::ArrayBuffer ab = bufVal.getObject(r).getArrayBuffer(r);
              if (ab.detached(r)) {
                throw makeWorkerDOMException(r, "ArrayBuffer is detached.", "InvalidStateError");
              }
              size_t ab_size = ab.size(r);
              uint8_t *ab_data = ab.data(r);
              if (ab_data != nullptr && byte_off_d <= static_cast<double>(ab_size)) {
                size_t byte_off = static_cast<size_t>(byte_off_d);
                if (byte_len <= ab_size - byte_off) {
                  workerFillRandomBytes(ab_data + byte_off, byte_len);
                }
              }
            }
            return jsi::Value(r, view);
          }));
  cryptoProto.setProperty(
      rt,
      "randomUUID",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "randomUUID"),
          0,
          [](jsi::Runtime &r, const jsi::Value &thisVal, const jsi::Value *, size_t) -> jsi::Value {
            jsi::Value gCrypto = r.global().getProperty(r, "crypto");
            if (!thisVal.isObject() || !gCrypto.isObject() ||
                !jsi::Object::strictEquals(r, thisVal.getObject(r), gCrypto.getObject(r))) {
              throw makeWorkerTypeError(r, "Illegal invocation");
            }
            uint8_t b[16];
            workerFillRandomBytes(b, sizeof(b));
            return jsi::String::createFromUtf8(r, worker_core::formatWorkerUuidV4(b));
          }));
  jsi::Object objectCtor = global.getPropertyAsObject(rt, "Object");
  jsi::Object cryptoObj(rt);
  objectCtor.getPropertyAsFunction(rt, "setPrototypeOf").call(rt, cryptoObj, cryptoProto);
  global.setProperty(rt, "crypto", std::move(cryptoObj));
}

std::string workerBootstrapSource() {
  return std::string(R"JS(
    (function(g) {
      g.self = g;
      if (typeof g.queueMicrotask !== 'function') {
        g.queueMicrotask = function(fn) {
          Promise.resolve().then(function() { fn(); });
        };
      }
      if (typeof g.DOMException === 'undefined') {
        var DOM_CODES = {
          IndexSizeError: 1, NotFoundError: 8, NotSupportedError: 9, InvalidStateError: 11,
          SyntaxError: 12, TypeMismatchError: 17, SecurityError: 18, NetworkError: 19,
          AbortError: 20, QuotaExceededError: 22, TimeoutError: 23, DataCloneError: 25
        };
        class DOMException extends Error {
          constructor(message, name) {
            super(message === undefined ? '' : String(message));
            Object.defineProperty(this, 'name', {
              value: name === undefined ? 'Error' : String(name),
              configurable: true,
              writable: true,
            });
          }
          get code() { return DOM_CODES[this.name] || 0; }
        }
        DOMException.DATA_CLONE_ERR = 25;
        g.DOMException = DOMException;
      }

      var listeners = Object.create(null);
      g.onmessage = null;
      g.onmessageerror = null;
      g.onerror = null;

      g.addEventListener = function(type, fn, opts) {
        if (fn == null) return;
        var t = String(type);
        var list = listeners[t] || (listeners[t] = []);
        for (var i = 0; i < list.length; i++) if (!list[i].removed && list[i].fn === fn) return;
        var once = typeof opts === 'object' && opts !== null && !!opts.once;
        list.push({ fn: fn, once: once, removed: false });
      };
      g.removeEventListener = function(type, fn) {
        var t = String(type);
        var list = listeners[t];
        if (!list) return;
        for (var i = 0; i < list.length; i++) {
          if (list[i].fn === fn) list[i].removed = true;
        }
        listeners[t] = list.filter(function(entry) { return !entry.removed; });
      };
      g.dispatchEvent = function(event) {
        if (!event || !event.type) return true;
        var t = String(event.type);
        var reportErr = function(e) {
          if (typeof g.__bnWorkerReportError === 'function') {
            g.__bnWorkerReportError(e && e.message ? String(e.message) : String(e));
          }
        };
        var prop = g['on' + t];
        if (typeof prop === 'function') {
          try { prop.call(g, event); } catch (e) { if (t !== 'error') reportErr(e); }
        }
        var list = listeners[t];
        if (list && list.length > 0) {
          var snap = list.slice();
          for (var i = 0; i < snap.length; i++) {
            var item = snap[i];
            if (item.removed) continue;
            if (item.once) g.removeEventListener(t, item.fn);
            try {
              if (typeof item.fn === 'function') item.fn.call(g, event);
              else if (item.fn && typeof item.fn.handleEvent === 'function') item.fn.handleEvent(event);
            } catch (e) {
              if (t !== 'error') reportErr(e);
            }
          }
        }
        return !event.defaultPrevented;
      };
      g.__bnWorkerDispatchError = function(message, filename) {
        var ev = {
          type: 'error',
          message: String(message),
          filename: String(filename || ''),
          lineno: 0,
          colno: 0,
          target: g,
          currentTarget: g,
          isTrusted: true,
          defaultPrevented: false,
          preventDefault: function() { ev.defaultPrevented = true; },
        };
        g.dispatchEvent(ev);
        return !!ev.defaultPrevented;
      };
      g.__bnWorkerDispatchMessage = function(data) {
        var ev = {
          type: 'message',
          data: data,
          origin: '',
          lastEventId: '',
          source: null,
          ports: [],
          target: g,
          currentTarget: g,
          isTrusted: true,
          defaultPrevented: false,
          preventDefault: function() { ev.defaultPrevented = true; },
        };
        g.dispatchEvent(ev);
      };
    })(globalThis);
  )JS") + makeUrlBootstrapJs("globalThis.__bnWorkerUrl", /*delete_api_after_install=*/true);
}

} // namespace bake::worker_detail
