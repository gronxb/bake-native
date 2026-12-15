#include "bake_worker.h"
#include "bake_console_format.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <deque>
#include <mutex>
#include <queue>
#include <thread>
#include <vector>

#include <hermes/Public/GCConfig.h>
#include <hermes/Public/RuntimeConfig.h>
#include <hermes/hermes.h>

#if defined(__APPLE__)
#include <stdlib.h> // arc4random_buf
#elif defined(_WIN32)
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

namespace bake {

namespace jsi = facebook::jsi;
using Clock = std::chrono::steady_clock;

enum class MainEventKind : uint8_t {
  Message = 0,
  Error,
  Console,
  Closed,
};

struct MainEvent {
  MainEventKind kind = MainEventKind::Message;
  uint32_t worker_id = 0;
  CloneGraph payload;
  int console_level = 0;
  std::string message;
  std::string filename;
};

struct MainInbox {
  std::mutex mu;
  std::deque<MainEvent> events;
  bool alive = true;
  bool notified = false;
  WorkerWakeMain wake_main;

  void push(MainEvent ev) {
    bool should_wake = false;
    {
      std::lock_guard<std::mutex> lk(mu);
      if (!alive) return;
      events.push_back(std::move(ev));
      if (!notified) {
        notified = true;
        should_wake = true;
      }
    }
    if (should_wake && wake_main) {
      wake_main();
    }
  }

  std::deque<MainEvent> takeAll() {
    std::deque<MainEvent> batch;
    {
      std::lock_guard<std::mutex> lk(mu);
      batch.swap(events);
      notified = false;
    }
    return batch;
  }

  void shutdown() {
    std::lock_guard<std::mutex> lk(mu);
    alive = false;
    events.clear();
    notified = false;
  }
};

namespace {

// 1 MiB initial heap + aggressive unused page release + compact register stack
// keeps idle and light workers very small while still scaling up on demand.
constexpr ::hermes::vm::gcheapsize_t kWorkerInitHeapBytes = 1u << 20;
constexpr unsigned kWorkerMaxNumRegisters = 32u * 1024u;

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
    } else {
      break;
    }
  }
#endif
}

bool isValidWorkerChunkId(const std::string &id) {
  if (id.empty() || id.size() > 256) return false;
  if (id[0] == '/' || id.back() == '/') return false;
  size_t seg_start = 0;
  for (size_t i = 0; i <= id.size(); ++i) {
    if (i == id.size() || id[i] == '/') {
      size_t seg_len = i - seg_start;
      if (seg_len == 0) return false;
      if ((seg_len == 1 && id[seg_start] == '.') ||
          (seg_len == 2 && id[seg_start] == '.' && id[seg_start + 1] == '.')) {
        return false;
      }
      seg_start = i + 1;
    } else {
      unsigned char ch = static_cast<unsigned char>(id[i]);
      bool ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-';
      if (!ok) return false;
    }
  }
  return true;
}

std::string normalizeWorkerSpecifier(const std::string &raw) {
  std::string s = raw;
  // Strip leading "./"
  while (s.size() >= 2 && s[0] == '.' && s[1] == '/') {
    s.erase(0, 2);
  }
  // If passed a bundle-relative URL like "bake://workers/foo.hbc" or "file:///workers/foo.hbc"
  auto scheme_pos = s.find("://");
  if (scheme_pos != std::string::npos) {
    std::string scheme = s.substr(0, scheme_pos);
    if (scheme == "bake" || scheme == "file") {
      s = s.substr(scheme_pos + 3);
    }
  }
  while (!s.empty() && s[0] == '/') {
    s.erase(0, 1);
  }
  // Drop query / hash if present
  auto q = s.find_first_of("?#");
  if (q != std::string::npos) {
    s.resize(q);
  }
  return s;
}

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

bool isIntegerTypedArrayTag(const std::string &tag) {
  return tag == "Int8Array" || tag == "Uint8Array" || tag == "Uint8ClampedArray" ||
         tag == "Int16Array" || tag == "Uint16Array" || tag == "Int32Array" ||
         tag == "Uint32Array" || tag == "BigInt64Array" || tag == "BigUint64Array";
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
            auto readU32 = [&](size_t &pos) -> uint32_t {
              if (pos + 4 > written) return 0;
              uint32_t v = static_cast<uint32_t>(buf[pos]) |
                           (static_cast<uint32_t>(buf[pos + 1]) << 8) |
                           (static_cast<uint32_t>(buf[pos + 2]) << 16) |
                           (static_cast<uint32_t>(buf[pos + 3]) << 24);
              pos += 4;
              return v;
            };
            size_t pos = 0;
            uint32_t n = readU32(pos);
            jsi::Array pairs(r, n);
            for (uint32_t i = 0; i < n; ++i) {
              uint32_t kl = readU32(pos);
              if (pos + kl > written) break;
              jsi::String ks = jsi::String::createFromUtf8(r, buf.data() + pos, kl);
              pos += kl;
              uint32_t vl = readU32(pos);
              if (pos + vl > written) break;
              jsi::String vs = jsi::String::createFromUtf8(r, buf.data() + pos, vl);
              pos += vl;
              jsi::Array pair(r, 2);
              pair.setValueAtIndex(r, 0, std::move(ks));
              pair.setValueAtIndex(r, 1, std::move(vs));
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
            uint32_t n = static_cast<uint32_t>(pairs.size(r));
            std::vector<uint8_t> in;
            auto writeU32 = [&](uint32_t v) {
              in.push_back(static_cast<uint8_t>(v & 0xff));
              in.push_back(static_cast<uint8_t>((v >> 8) & 0xff));
              in.push_back(static_cast<uint8_t>((v >> 16) & 0xff));
              in.push_back(static_cast<uint8_t>((v >> 24) & 0xff));
            };
            writeU32(n);
            for (uint32_t i = 0; i < n; ++i) {
              jsi::Array pair = pairs.getValueAtIndex(r, i).getObject(r).getArray(r);
              std::string k = pair.getValueAtIndex(r, 0).getString(r).utf8(r);
              std::string v = pair.getValueAtIndex(r, 1).getString(r).utf8(r);
              writeU32(static_cast<uint32_t>(k.size()));
              in.insert(in.end(), k.begin(), k.end());
              writeU32(static_cast<uint32_t>(v.size()));
              in.insert(in.end(), v.begin(), v.end());
            }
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
            if (!isIntegerTypedArrayTag(tag)) {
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
            workerFillRandomBytes(b, 16);
            b[6] = (b[6] & 0x0f) | 0x40;
            b[8] = (b[8] & 0x3f) | 0x80;
            char out[37];
            std::snprintf(
                out,
                sizeof(out),
                "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
                b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
                b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
            return jsi::String::createFromUtf8(r, out);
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
  )JS") + R"JS(
    (function(g) {
      if (typeof g.URLSearchParams === 'undefined' && g.__bnWorkerUrl && typeof g.__bnWorkerUrl.formParse === 'function') {
        var api = g.__bnWorkerUrl;
        var US = Symbol('bake.worker.url');
        var noUpdate = function() {};
        class URLSearchParams {
          constructor(init) {
            if (init === undefined) init = '';
            this[US] = { list: [], update: noUpdate };
            if (init instanceof URLSearchParams) {
              this[US].list = init[US].list.map(function(p) { return [p[0], p[1]]; });
            } else if (init !== null && typeof init === 'object' && typeof init[Symbol.iterator] === 'function') {
              for (var pair of init) {
                var p = Array.from(pair);
                if (p.length !== 2) throw new TypeError("URLSearchParams sequence initializer must contain pairs");
                this[US].list.push([String(p[0]), String(p[1])]);
              }
            } else if (init !== null && typeof init === 'object') {
              var keys = Object.keys(init);
              for (var i = 0; i < keys.length; i++) this[US].list.push([String(keys[i]), String(init[keys[i]])]);
            } else {
              var s = String(init);
              if (s.length > 0 && s[0] === '?') s = s.slice(1);
              this[US].list = s.length > 0 ? api.formParse(s) : [];
            }
          }
          get size() { return this[US].list.length; }
          get(name) {
            name = String(name);
            for (var i = 0; i < this[US].list.length; i++) if (this[US].list[i][0] === name) return this[US].list[i][1];
            return null;
          }
          getAll(name) {
            name = String(name);
            var out = [];
            for (var i = 0; i < this[US].list.length; i++) if (this[US].list[i][0] === name) out.push(this[US].list[i][1]);
            return out;
          }
          set(name, value) {
            name = String(name); value = String(value);
            var list = this[US].list, idx = -1;
            for (var i = 0; i < list.length; i++) if (list[i][0] === name) { idx = i; break; }
            if (idx < 0) list.push([name, value]);
            else {
              list[idx][1] = value;
              this[US].list = list.filter(function(p, j) { return j <= idx || p[0] !== name; });
            }
            this[US].update();
          }
          append(name, value) { this[US].list.push([String(name), String(value)]); this[US].update(); }
          has(name, value) {
            name = String(name);
            var hasVal = value !== undefined;
            var val = hasVal ? String(value) : '';
            return this[US].list.some(function(p) { return p[0] === name && (!hasVal || p[1] === val); });
          }
          delete(name, value) {
            name = String(name);
            var hasVal = value !== undefined;
            var val = hasVal ? String(value) : '';
            this[US].list = this[US].list.filter(function(p) { return p[0] !== name || (hasVal && p[1] !== val); });
            this[US].update();
          }
          sort() {
            this[US].list = this[US].list
              .map(function(p, i) { return [p, i]; })
              .sort(function(a, b) { return a[0][0] < b[0][0] ? -1 : a[0][0] > b[0][0] ? 1 : a[1] - b[1]; })
              .map(function(x) { return x[0]; });
            this[US].update();
          }
          forEach(fn, thisArg) {
            var snap = this[US].list.slice();
            for (var i = 0; i < snap.length; i++) fn.call(thisArg, snap[i][1], snap[i][0], this);
          }
          *entries() { for (var i = 0; i < this[US].list.length; i++) yield [this[US].list[i][0], this[US].list[i][1]]; }
          *keys() { for (var i = 0; i < this[US].list.length; i++) yield this[US].list[i][0]; }
          *values() { for (var i = 0; i < this[US].list.length; i++) yield this[US].list[i][1]; }
          [Symbol.iterator]() { return this.entries(); }
          toString() { return api.formEncode(this[US].list); }
        }
        class URL {
          constructor(url, base) {
            var uStr = url instanceof URL ? url.href : String(url);
            var h = base === undefined ? api.urlParse(uStr) : api.urlParse(uStr, base instanceof URL ? base.href : String(base));
            if (h === null) throw new TypeError("Invalid URL '" + uStr + "'");
            var params = new URLSearchParams(api.urlGet(h, 9));
            params[US].update = function() { api.urlSet(h, 9, params.toString()); };
            this[US] = { h: h, params: params };
          }
          static canParse(url, base) { try { new URL(url, base); return true; } catch (_) { return false; } }
          static parse(url, base) { try { return new URL(url, base); } catch (_) { return null; } }
          get href() { return api.urlGet(this[US].h, 0); }
          set href(v) {
            var s = String(v);
            if (!api.urlSet(this[US].h, 0, s)) throw new TypeError("Invalid URL '" + s + "'");
            var q = api.urlGet(this[US].h, 9);
            this[US].params[US].list = q.length > 1 ? api.formParse(q.slice(1)) : [];
          }
          get origin() { return api.urlGet(this[US].h, 1); }
          get protocol() { return api.urlGet(this[US].h, 2); }
          set protocol(v) { api.urlSet(this[US].h, 2, String(v)); }
          get username() { return api.urlGet(this[US].h, 3); }
          set username(v) { api.urlSet(this[US].h, 3, String(v)); }
          get password() { return api.urlGet(this[US].h, 4); }
          set password(v) { api.urlSet(this[US].h, 4, String(v)); }
          get host() { return api.urlGet(this[US].h, 5); }
          set host(v) { api.urlSet(this[US].h, 5, String(v)); }
          get hostname() { return api.urlGet(this[US].h, 6); }
          set hostname(v) { api.urlSet(this[US].h, 6, String(v)); }
          get port() { return api.urlGet(this[US].h, 7); }
          set port(v) { api.urlSet(this[US].h, 7, String(v)); }
          get pathname() { return api.urlGet(this[US].h, 8); }
          set pathname(v) { api.urlSet(this[US].h, 8, String(v)); }
          get search() { return api.urlGet(this[US].h, 9); }
          set search(v) {
            var s = String(v);
            api.urlSet(this[US].h, 9, s);
            var trimmed = s.length > 0 && s[0] === '?' ? s.slice(1) : s;
            this[US].params[US].list = trimmed.length > 0 ? api.formParse(trimmed) : [];
          }
          get searchParams() { return this[US].params; }
          get hash() { return api.urlGet(this[US].h, 10); }
          set hash(v) { api.urlSet(this[US].h, 10, String(v)); }
          toString() { return this.href; }
          toJSON() { return this.href; }
        }
        g.URLSearchParams = URLSearchParams;
        g.URL = URL;
        delete g.__bnWorkerUrl;
      }
    })(globalThis);
  )JS";
}

} // namespace

class WorkerInstance {
public:
  WorkerInstance(
      uint32_t id,
      std::string source_url,
      std::string name,
      std::shared_ptr<const jsi::Buffer> script_buf,
      std::shared_ptr<MainInbox> inbox)
      : id_(id),
        source_url_(std::move(source_url)),
        name_(std::move(name)),
        script_buf_(std::move(script_buf)),
        inbox_(std::move(inbox)),
        start_time_(Clock::now()) {}

  ~WorkerInstance() {
    terminateAndJoin();
  }

  void start() {
    thread_ = std::thread([this]() { run(); });
  }

  void postMessage(CloneGraph msg) {
    {
      std::lock_guard<std::mutex> lk(mu_);
      if (terminated_ || closed_) return;
      incoming_.push_back(std::move(msg));
    }
    cv_.notify_one();
  }

  void requestTerminate() {
    {
      std::lock_guard<std::mutex> lk(mu_);
      terminated_ = true;
    }
    {
      std::lock_guard<std::mutex> rlk(rt_mu_);
      if (raw_rt_) {
        raw_rt_->asyncTriggerTimeout();
      }
    }
    cv_.notify_one();
  }

  void terminateAndJoin() {
    requestTerminate();
    if (thread_.joinable()) {
      thread_.join();
    }
  }

  bool isTerminated() const {
    std::lock_guard<std::mutex> lk(mu_);
    return terminated_ || closed_;
  }

private:
  struct TimerTask {
    uint32_t id = 0;
    Clock::time_point fire_at;
    double delay_ms = 0.0;
    bool repeat = false;
  };
  struct TimerCompare {
    bool operator()(const TimerTask &a, const TimerTask &b) const {
      return a.fire_at > b.fire_at;
    }
  };
  struct TimerCallback {
    std::shared_ptr<jsi::Function> fn;
    std::vector<jsi::Value> args;
    bool repeat = false;
    double delay_ms = 0.0;
  };

  void emitError(facebook::hermes::HermesRuntime *rt, const std::string &msg) {
    if (isTerminated()) return;
    if (rt) {
      try {
        jsi::Value fnVal = rt->global().getProperty(*rt, "__bnWorkerDispatchError");
        if (fnVal.isObject() && fnVal.getObject(*rt).isFunction(*rt)) {
          jsi::Value prevented = fnVal.getObject(*rt).getFunction(*rt).call(
              *rt, jsi::String::createFromUtf8(*rt, msg), jsi::String::createFromUtf8(*rt, source_url_));
          if (prevented.isBool() && prevented.getBool()) {
            return;
          }
        }
      } catch (...) {
        // Fall through to report error to main thread.
      }
    }
    MainEvent ev;
    ev.kind = MainEventKind::Error;
    ev.worker_id = id_;
    ev.message = msg;
    ev.filename = source_url_;
    inbox_->push(std::move(ev));
  }

  static double clampTimerDelayMs(jsi::Runtime &r, const jsi::Value *args, size_t count) {
    if (count < 2 || args[1].isUndefined()) return 0.0;
    double delay = 0.0;
    if (args[1].isNumber()) {
      delay = args[1].getNumber();
    } else {
      try {
        jsi::Function numFn = r.global().getPropertyAsFunction(r, "Number");
        jsi::Value coerced = numFn.call(r, args[1]);
        if (coerced.isNumber()) delay = coerced.getNumber();
      } catch (...) {
        delay = 0.0;
      }
    }
    // WebIDL 32-bit signed integer timer limit (2147483647 ms); NaN/Infinity/negative clamp to 0.
    constexpr double kMaxTimerDelayMs = 2147483647.0;
    if (!std::isfinite(delay) || delay <= 0.0) return 0.0;
    if (delay > kMaxTimerDelayMs) return kMaxTimerDelayMs;
    return delay;
  }

  void installWorkerGlobals(facebook::hermes::HermesRuntime &rt) {
    jsi::Object global = rt.global();

    global.setProperty(rt, "name", jsi::String::createFromUtf8(rt, name_));

    // self.postMessage(message, transfer?)
    global.setProperty(
        rt,
        "postMessage",
        jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, "postMessage"),
            2,
            [this](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
              if (count < 1) {
                throw makeWorkerTypeError(r, "Failed to execute 'postMessage': 1 argument required.");
              }
              const jsi::Value *transfer = (count >= 2 && !args[1].isUndefined()) ? &args[1] : nullptr;
              CloneGraph payload = structuredCloneSerialize(r, args[0], transfer);
              MainEvent ev;
              ev.kind = MainEventKind::Message;
              ev.worker_id = id_;
              ev.payload = std::move(payload);
              inbox_->push(std::move(ev));
              return jsi::Value::undefined();
            }));

    // self.close()
    global.setProperty(
        rt,
        "close",
        jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, "close"),
            0,
            [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
              {
                std::lock_guard<std::mutex> lk(mu_);
                closed_ = true;
              }
              cv_.notify_one();
              return jsi::Value::undefined();
            }));

    // console.{log,info,warn,error,debug}
    jsi::Object consoleObj(rt);
    auto makeLog = [this, &rt](const char *name, int level) {
      return jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, name),
          1,
          [this, level](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string msg;
            for (size_t i = 0; i < count; ++i) {
              if (i > 0) msg.push_back(' ');
              msg += consoleArgText(r, args[i], workerValueToLogString);
            }
            MainEvent ev;
            ev.kind = MainEventKind::Console;
            ev.worker_id = id_;
            ev.console_level = level;
            ev.message = std::move(msg);
            inbox_->push(std::move(ev));
            return jsi::Value::undefined();
          });
    };
    consoleObj.setProperty(rt, "log", makeLog("log", 0));
    consoleObj.setProperty(rt, "debug", makeLog("debug", 0));
    consoleObj.setProperty(rt, "info", makeLog("info", 0));
    consoleObj.setProperty(rt, "warn", makeLog("warn", 1));
    consoleObj.setProperty(rt, "error", makeLog("error", 2));
    global.setProperty(rt, "console", std::move(consoleObj));
    installConsoleFormat(rt);

    // performance.now()
    jsi::Object perf(rt);
    perf.setProperty(
        rt,
        "now",
        jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, "now"),
            0,
            [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
              auto elapsed = std::chrono::duration<double, std::milli>(Clock::now() - start_time_).count();
              return jsi::Value(elapsed);
            }));
    global.setProperty(rt, "performance", std::move(perf));

    // Internal error reporter used by worker dispatchEvent on uncaught listener errors.
    global.setProperty(
        rt,
        "__bnWorkerReportError",
        jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, "__bnWorkerReportError"),
            1,
            [this, &rt](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
              std::string msg = (count >= 1) ? workerValueToLogString(r, args[0]) : "Worker error";
              emitError(&rt, msg);
              return jsi::Value::undefined();
            }));

    // Timers (worker-local min-heap)
    auto makeTimer = [this, &rt](const char *name, bool repeat) {
      return jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, name),
          2,
          [this, repeat](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isObject() || !args[0].getObject(r).isFunction(r)) {
              return jsi::Value(0);
            }
            double delay = clampTimerDelayMs(r, args, count);
            uint32_t tid = next_timer_id_++;
            TimerCallback cb;
            cb.fn = std::make_shared<jsi::Function>(args[0].getObject(r).getFunction(r));
            cb.repeat = repeat;
            cb.delay_ms = delay;
            if (count > 2) {
              cb.args.reserve(count - 2);
              for (size_t i = 2; i < count; ++i) {
                cb.args.emplace_back(r, args[i]);
              }
            }
            timer_callbacks_.emplace(tid, std::move(cb));
            TimerTask task;
            task.id = tid;
            task.delay_ms = delay;
            task.repeat = repeat;
            task.fire_at = Clock::now() + std::chrono::microseconds(static_cast<int64_t>(delay * 1000.0));
            timer_heap_.push(task);
            return jsi::Value(static_cast<double>(tid));
          });
    };
    auto clearTimer = jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, "clearTimeout"),
        1,
        [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          if (count >= 1 && args[0].isNumber()) {
            double n = args[0].getNumber();
            if (std::isfinite(n) && n >= 0.0 && n <= 4294967295.0) {
              timer_callbacks_.erase(static_cast<uint32_t>(n));
            }
          }
          return jsi::Value::undefined();
        });
    global.setProperty(rt, "setTimeout", makeTimer("setTimeout", false));
    global.setProperty(rt, "setInterval", makeTimer("setInterval", true));
    global.setProperty(rt, "clearTimeout", jsi::Value(rt, clearTimer));
    global.setProperty(rt, "clearInterval", std::move(clearTimer));

    // crypto & URL primitives
    installWorkerCrypto(rt);
    jsi::Object urlApi(rt);
    installWorkerUrlPrimitives(rt, urlApi);
    global.setProperty(rt, "__bnWorkerUrl", std::move(urlApi));

    // Bootstrap EventTarget / DOMException / URL / URLSearchParams / self
    std::string boot = workerBootstrapSource();
    rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(boot)), "bake-worker-bootstrap.js");
    rt.drainMicrotasks();
  }

  void run() {
    auto gc_cfg = ::hermes::vm::GCConfig::Builder()
                      .withInitHeapSize(kWorkerInitHeapBytes)
                      .withShouldReleaseUnused(::hermes::vm::kReleaseUnusedYoungOnFull)
                      .withName("bake-worker")
                      .build();
    auto rt_cfg = ::hermes::vm::RuntimeConfig::Builder()
                      .withGCConfig(gc_cfg)
                      .withMaxNumRegisters(kWorkerMaxNumRegisters)
                      .withMicrotaskQueue(true)
                      .withAsyncBreakCheckInEval(true)
                      .withIntl(true)
                      .build();

    std::unique_ptr<facebook::hermes::HermesRuntime> rt = facebook::hermes::makeHermesRuntime(rt_cfg);
    {
      std::lock_guard<std::mutex> rlk(rt_mu_);
      raw_rt_ = rt.get();
      if (isTerminated()) {
        raw_rt_->asyncTriggerTimeout();
      }
    }

    try {
      installWorkerGlobals(*rt);
      if (!isTerminated() && script_buf_) {
        rt->evaluateJavaScript(script_buf_, source_url_);
        rt->drainMicrotasks();
      }
    } catch (const std::exception &e) {
      emitError(rt.get(), e.what());
    } catch (...) {
      emitError(rt.get(), "Unknown worker startup exception");
    }

    // Event loop
    while (true) {
      std::deque<CloneGraph> messages;
      {
        std::unique_lock<std::mutex> lk(mu_);
        if (terminated_ || closed_) break;

        // Purge cancelled timers at the top of the heap before waiting.
        while (!timer_heap_.empty() && timer_callbacks_.find(timer_heap_.top().id) == timer_callbacks_.end()) {
          timer_heap_.pop();
        }

        if (incoming_.empty()) {
          if (timer_heap_.empty()) {
            cv_.wait(lk, [this]() { return terminated_ || closed_ || !incoming_.empty(); });
          } else {
            auto next_fire = timer_heap_.top().fire_at;
            cv_.wait_until(lk, next_fire, [this]() { return terminated_ || closed_ || !incoming_.empty(); });
          }
        }
        if (terminated_ || closed_) break;
        if (!incoming_.empty()) {
          messages.swap(incoming_);
        }
      }

      // 1. Deliver incoming messages in FIFO order.
      for (const auto &msg : messages) {
        if (isTerminated()) break;
        try {
          jsi::Value val = structuredCloneDeserialize(*rt, msg);
          jsi::Value dispatchVal = rt->global().getProperty(*rt, "__bnWorkerDispatchMessage");
          if (dispatchVal.isObject() && dispatchVal.getObject(*rt).isFunction(*rt)) {
            dispatchVal.getObject(*rt).getFunction(*rt).call(*rt, val);
          }
          rt->drainMicrotasks();
        } catch (const std::exception &e) {
          emitError(rt.get(), e.what());
        } catch (...) {
          emitError(rt.get(), "Unknown worker message exception");
        }
      }

      // 2. Snapshot due timers before executing so 0ms setInterval reschedules run on the next turn
      //    and never starve incoming messages.
      auto now = Clock::now();
      std::vector<TimerTask> due_timers;
      while (!timer_heap_.empty() && timer_heap_.top().fire_at <= now) {
        due_timers.push_back(timer_heap_.top());
        timer_heap_.pop();
      }
      for (const auto &top : due_timers) {
        if (isTerminated()) break;
        auto it = timer_callbacks_.find(top.id);
        if (it == timer_callbacks_.end()) continue;

        auto fn = it->second.fn;
        bool repeat = it->second.repeat;
        double delay_ms = it->second.delay_ms;
        std::vector<jsi::Value> call_args;
        call_args.reserve(it->second.args.size());
        for (const auto &a : it->second.args) {
          call_args.emplace_back(*rt, a);
        }
        if (!repeat) {
          timer_callbacks_.erase(it);
        }

        try {
          if (call_args.empty()) {
            fn->call(*rt);
          } else {
            fn->call(*rt, static_cast<const jsi::Value *>(call_args.data()), call_args.size());
          }
          rt->drainMicrotasks();
        } catch (const std::exception &e) {
          emitError(rt.get(), e.what());
        } catch (...) {
          emitError(rt.get(), "Unknown worker timer exception");
        }

        // Re-arm repeating timer only if callback did not cancel it.
        if (repeat && !isTerminated() && timer_callbacks_.find(top.id) != timer_callbacks_.end()) {
          TimerTask next;
          next.id = top.id;
          next.repeat = true;
          next.delay_ms = delay_ms;
          next.fire_at = Clock::now() + std::chrono::microseconds(static_cast<int64_t>(delay_ms * 1000.0));
          timer_heap_.push(next);
        }
      }
    }

    bool notify_closed = false;
    {
      std::lock_guard<std::mutex> lk(mu_);
      notify_closed = closed_ && !terminated_;
    }

    // Release JS references before destroying HermesRuntime.
    timer_callbacks_.clear();
    while (!timer_heap_.empty()) timer_heap_.pop();
    {
      std::lock_guard<std::mutex> rlk(rt_mu_);
      raw_rt_ = nullptr;
    }
    rt.reset();

    if (notify_closed) {
      MainEvent ev;
      ev.kind = MainEventKind::Closed;
      ev.worker_id = id_;
      inbox_->push(std::move(ev));
    }
  }

  uint32_t id_;
  std::string source_url_;
  std::string name_;
  std::shared_ptr<const jsi::Buffer> script_buf_;
  std::shared_ptr<MainInbox> inbox_;
  Clock::time_point start_time_;

  mutable std::mutex mu_;
  std::condition_variable cv_;
  std::deque<CloneGraph> incoming_;
  bool terminated_ = false;
  bool closed_ = false;

  std::mutex rt_mu_;
  facebook::hermes::HermesRuntime *raw_rt_ = nullptr;

  // Accessed solely on the worker thread.
  uint32_t next_timer_id_ = 1;
  std::priority_queue<TimerTask, std::vector<TimerTask>, TimerCompare> timer_heap_;
  std::unordered_map<uint32_t, TimerCallback> timer_callbacks_;

  std::thread thread_;
};

// ---- WorkerManager ----

WorkerManager::WorkerManager(WorkerManagerConfig cfg)
    : cfg_(std::move(cfg)), inbox_(std::make_shared<MainInbox>()) {
  inbox_->wake_main = cfg_.wake_main;
}

WorkerManager::~WorkerManager() {
  terminateAll();
}

void WorkerManager::terminateAll() {
  if (inbox_) {
    inbox_->shutdown();
  }
  // Request termination on all workers concurrently first so multi-worker teardown runs in parallel.
  for (auto &kv : workers_) {
    if (kv.second.instance) {
      kv.second.instance->requestTerminate();
    }
  }
  for (auto &kv : workers_) {
    if (kv.second.instance) {
      kv.second.instance->terminateAndJoin();
    }
  }
  workers_.clear();
}

size_t WorkerManager::activeCount() const {
  return workers_.size();
}

uint32_t WorkerManager::spawnWorker(
    jsi::Runtime &rt,
    const std::string &specifier,
    const std::string &name,
    const jsi::Object &js_worker_obj) {
  std::string norm = normalizeWorkerSpecifier(specifier);
  if (!isValidWorkerChunkId(norm)) {
    throw makeWorkerDOMException(
        rt,
        "Failed to construct 'Worker': Invalid worker script specifier '" + specifier + "'.",
        "SyntaxError");
  }

  uint32_t id = next_worker_id_++;
  auto js_ref = std::make_shared<jsi::Object>(jsi::Value(rt, js_worker_obj).getObject(rt));

  std::shared_ptr<const jsi::Buffer> buf;
  std::string err;
  int rc = cfg_.load_chunk ? cfg_.load_chunk(norm.c_str(), &buf, &err) : -1;
  if (rc <= 0 || !buf) {
    // Match Web Worker behavior: report load failure asynchronously via worker.onerror.
    MainWorkerEntry entry;
    entry.js_worker = std::move(js_ref);
    workers_.emplace(id, std::move(entry));

    MainEvent ev;
    ev.kind = MainEventKind::Error;
    ev.worker_id = id;
    ev.filename = norm;
    ev.message = err.empty() ? ("Failed to load worker script: " + norm) : err;
    inbox_->push(std::move(ev));

    // Queue Closed right behind Error so workers_[id] and its JS root are released after onerror fires.
    MainEvent close_ev;
    close_ev.kind = MainEventKind::Closed;
    close_ev.worker_id = id;
    inbox_->push(std::move(close_ev));
    return id;
  }

  auto inst = std::make_shared<WorkerInstance>(id, norm, name, std::move(buf), inbox_);
  MainWorkerEntry entry;
  entry.instance = inst;
  entry.js_worker = std::move(js_ref);
  workers_.emplace(id, std::move(entry));
  inst->start();
  return id;
}

void WorkerManager::postToWorker(
    jsi::Runtime &rt,
    uint32_t worker_id,
    const jsi::Value &message,
    const jsi::Value *transfer) {
  // Always validate & serialize (and detach transfers) even if worker is already terminated,
  // matching the HTML Worker.prototype.postMessage spec.
  CloneGraph payload = structuredCloneSerialize(rt, message, transfer);
  auto it = workers_.find(worker_id);
  if (it != workers_.end() && it->second.instance) {
    it->second.instance->postMessage(std::move(payload));
  }
}

void WorkerManager::terminateWorker(uint32_t worker_id) {
  auto it = workers_.find(worker_id);
  if (it == workers_.end()) return;
  auto inst = std::move(it->second.instance);
  workers_.erase(it);
  if (inst) {
    inst->terminateAndJoin();
  }
}

void WorkerManager::install(jsi::Runtime &rt) {
  jsi::Object global = rt.global();

  // Internal C++ hooks consumed by the JS Worker class wrapper (deleted right after install).
  jsi::Object internal(rt);
  internal.setProperty(
      rt,
      "spawn",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "spawn"),
          3,
          [this](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3 || !args[2].isObject()) {
              throw makeWorkerTypeError(r, "Worker spawn requires specifier, name, and instance.");
            }
            std::string spec = args[0].isString() ? args[0].getString(r).utf8(r) : args[0].toString(r).utf8(r);
            std::string name = args[1].isString() ? args[1].getString(r).utf8(r) : "";
            uint32_t id = spawnWorker(r, spec, name, args[2].getObject(r));
            return jsi::Value(static_cast<double>(id));
          }));
  internal.setProperty(
      rt,
      "post",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "post"),
          3,
          [this](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[0].isNumber()) return jsi::Value::undefined();
            uint32_t id = static_cast<uint32_t>(args[0].getNumber());
            const jsi::Value *transfer = (count >= 3 && !args[2].isUndefined()) ? &args[2] : nullptr;
            postToWorker(r, id, args[1], transfer);
            return jsi::Value::undefined();
          }));
  internal.setProperty(
      rt,
      "terminate",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "terminate"),
          1,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1 && args[0].isNumber()) {
              terminateWorker(static_cast<uint32_t>(args[0].getNumber()));
            }
            return jsi::Value::undefined();
          }));
  global.setProperty(rt, "__bnWorkerInternal", std::move(internal));

  static constexpr const char *kMainWorkerJs = R"JS(
    (function(g) {
      var api = g.__bnWorkerInternal;
      delete g.__bnWorkerInternal;
      if (!api) return;

      var W = Symbol('bake.worker');
      class Worker {
        constructor(scriptURL, options) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to construct 'Worker': 1 argument required, but only 0 present.");
          }
          var spec;
          if (scriptURL && typeof scriptURL === 'object' && typeof scriptURL.href === 'string') {
            spec = scriptURL.href;
          } else {
            spec = String(scriptURL);
          }
          var name = (options && typeof options === 'object' && options.name != null) ? String(options.name) : '';
          this[W] = {
            id: 0,
            terminated: false,
            listeners: Object.create(null),
            onmessage: null,
            onmessageerror: null,
            onerror: null,
          };
          this[W].id = api.spawn(spec, name, this);
        }
        get onmessage() { return this[W].onmessage; }
        set onmessage(fn) { this[W].onmessage = typeof fn === 'function' ? fn : null; }
        get onmessageerror() { return this[W].onmessageerror; }
        set onmessageerror(fn) { this[W].onmessageerror = typeof fn === 'function' ? fn : null; }
        get onerror() { return this[W].onerror; }
        set onerror(fn) { this[W].onerror = typeof fn === 'function' ? fn : null; }
        postMessage(message, transferOrOptions) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'postMessage' on 'Worker': 1 argument required, but only 0 present.");
          }
          api.post(this[W].id, message, transferOrOptions);
        }
        terminate() {
          if (this[W].terminated) return;
          this[W].terminated = true;
          api.terminate(this[W].id);
        }
        addEventListener(type, listener, options) {
          if (listener == null) return;
          var t = String(type);
          var list = this[W].listeners[t] || (this[W].listeners[t] = []);
          for (var i = 0; i < list.length; i++) if (!list[i].removed && list[i].fn === listener) return;
          var once = typeof options === 'object' && options !== null && !!options.once;
          list.push({ fn: listener, once: once, removed: false });
        }
        removeEventListener(type, listener) {
          var t = String(type);
          var list = this[W].listeners[t];
          if (!list) return;
          for (var i = 0; i < list.length; i++) {
            if (list[i].fn === listener) list[i].removed = true;
          }
          this[W].listeners[t] = list.filter(function(entry) { return !entry.removed; });
        }
        dispatchEvent(event) {
          if (!event || !event.type) return true;
          var t = String(event.type);
          var prop = this[W]['on' + t];
          if (typeof prop === 'function') {
            try { prop.call(this, event); } catch (e) {
              if (g.console) g.console.error(e && e.stack ? e.stack : String(e));
            }
          }
          var list = this[W].listeners[t];
          if (list && list.length > 0) {
            var snap = list.slice();
            for (var i = 0; i < snap.length; i++) {
              var item = snap[i];
              if (item.removed) continue;
              if (item.once) this.removeEventListener(t, item.fn);
              try {
                if (typeof item.fn === 'function') item.fn.call(this, event);
                else if (item.fn && typeof item.fn.handleEvent === 'function') item.fn.handleEvent(event);
              } catch (e) {
                if (g.console) g.console.error(e && e.stack ? e.stack : String(e));
              }
            }
          }
          return !event.defaultPrevented;
        }
      }
      Object.defineProperty(Worker.prototype, Symbol.toStringTag, { value: 'Worker' });
      Object.defineProperty(g, 'Worker', { value: Worker, writable: true, configurable: true, enumerable: false });
    })(globalThis);
  )JS";

  rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(kMainWorkerJs), "bake-main-worker.js");
}

size_t WorkerManager::drainEvents(jsi::Runtime &rt) {
  auto batch = inbox_->takeAll();
  if (batch.empty()) return 0;

  auto dispatchSafe = [&](const std::shared_ptr<jsi::Object> &js_worker, jsi::Object event) {
    jsi::Value fnVal = js_worker->getProperty(rt, "dispatchEvent");
    if (fnVal.isObject() && fnVal.getObject(rt).isFunction(rt)) {
      fnVal.getObject(rt).getFunction(rt).callWithThis(rt, *js_worker, std::move(event));
    }
  };

  auto makePreventDefault = [&]() {
    return jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, "preventDefault"),
        0,
        [](jsi::Runtime &r, const jsi::Value &thisVal, const jsi::Value *, size_t) -> jsi::Value {
          if (thisVal.isObject()) {
            thisVal.getObject(r).setProperty(r, "defaultPrevented", true);
          }
          return jsi::Value::undefined();
        });
  };

  size_t processed = 0;
  for (const auto &ev : batch) {
    ++processed;
    try {
      switch (ev.kind) {
        case MainEventKind::Console: {
          if (cfg_.console_log) {
            cfg_.console_log(ev.console_level, ev.message.c_str());
          }
          break;
        }
        case MainEventKind::Message: {
          auto it = workers_.find(ev.worker_id);
          if (it == workers_.end() || !it->second.js_worker) break;
          auto js_worker = it->second.js_worker;
          try {
            jsi::Value data = structuredCloneDeserialize(rt, ev.payload);
            jsi::Object event(rt);
            event.setProperty(rt, "type", jsi::String::createFromAscii(rt, "message"));
            event.setProperty(rt, "data", std::move(data));
            event.setProperty(rt, "origin", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "lastEventId", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "source", jsi::Value::null());
            event.setProperty(rt, "ports", jsi::Array(rt, 0));
            event.setProperty(rt, "target", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "currentTarget", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "isTrusted", true);
            event.setProperty(rt, "defaultPrevented", false);
            event.setProperty(rt, "preventDefault", makePreventDefault());
            dispatchSafe(js_worker, std::move(event));
          } catch (const std::exception &) {
            jsi::Object event(rt);
            event.setProperty(rt, "type", jsi::String::createFromAscii(rt, "messageerror"));
            event.setProperty(rt, "data", jsi::Value::null());
            event.setProperty(rt, "origin", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "lastEventId", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "source", jsi::Value::null());
            event.setProperty(rt, "ports", jsi::Array(rt, 0));
            event.setProperty(rt, "target", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "currentTarget", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "isTrusted", true);
            event.setProperty(rt, "defaultPrevented", false);
            event.setProperty(rt, "preventDefault", makePreventDefault());
            dispatchSafe(js_worker, std::move(event));
          }
          break;
        }
        case MainEventKind::Error: {
          auto it = workers_.find(ev.worker_id);
          if (it == workers_.end() || !it->second.js_worker) break;
          auto js_worker = it->second.js_worker;
          jsi::Object event(rt);
          event.setProperty(rt, "type", jsi::String::createFromAscii(rt, "error"));
          event.setProperty(rt, "message", jsi::String::createFromUtf8(rt, ev.message));
          event.setProperty(rt, "filename", jsi::String::createFromUtf8(rt, ev.filename));
          event.setProperty(rt, "lineno", 0);
          event.setProperty(rt, "colno", 0);
          event.setProperty(rt, "target", jsi::Value(rt, *js_worker));
          event.setProperty(rt, "currentTarget", jsi::Value(rt, *js_worker));
          event.setProperty(rt, "isTrusted", true);
          event.setProperty(rt, "defaultPrevented", false);
          event.setProperty(rt, "preventDefault", makePreventDefault());
          dispatchSafe(js_worker, std::move(event));
          break;
        }
        case MainEventKind::Closed: {
          auto it = workers_.find(ev.worker_id);
          if (it != workers_.end()) {
            auto inst = std::move(it->second.instance);
            workers_.erase(it);
            if (inst) {
              inst->terminateAndJoin();
            }
          }
          break;
        }
      }
    } catch (const std::exception &e) {
      if (cfg_.console_log) {
        std::string msg = "Uncaught Worker event error: ";
        msg += e.what();
        cfg_.console_log(2, msg.c_str());
      }
    } catch (...) {
      if (cfg_.console_log) {
        cfg_.console_log(2, "Uncaught Worker event error");
      }
    }
  }
  rt.drainMicrotasks();
  return processed;
}

} // namespace bake
