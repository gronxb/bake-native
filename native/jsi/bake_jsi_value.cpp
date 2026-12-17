#include "bake_jsi_internal.h"

#include <algorithm>
#include <cstring>
#include <limits>
#include <sstream>
#include <thread>
#include <utility>

namespace bake::detail {

namespace jsi = facebook::jsi;

uint64_t currentThreadHash() {
  return static_cast<uint64_t>(std::hash<std::thread::id>{}(std::this_thread::get_id()));
}

BakeNodeState::BakeNodeState(bake_node *node, bool is_root, std::shared_ptr<JsiFinalizerStats> stats)
    : node_(node), is_root_(is_root), stats_(std::move(stats)) {}

BakeNodeState::~BakeNodeState() {
  if (stats_) {
    uint64_t th = currentThreadHash();
    stats_->last_finalizer_thread_hash.store(th, std::memory_order_relaxed);
    stats_->total_finalized.fetch_add(1, std::memory_order_relaxed);
    if (th == stats_->main_thread_hash) {
      stats_->same_thread_finalized.fetch_add(1, std::memory_order_relaxed);
    } else {
      stats_->other_thread_finalized.fetch_add(1, std::memory_order_relaxed);
    }
  }
  if (node_ != nullptr && !is_root_) {
    bake_node_release_async(node_);
    node_ = nullptr;
  }
}

bake_node *unwrapNode(jsi::Runtime &rt, const jsi::Value &val) {
  if (!val.isObject()) return nullptr;
  jsi::Object obj = val.getObject(rt);
  // A typed hasNativeState performs its own getNativeState and dynamic cast.
  if (!obj.hasNativeState(rt)) return nullptr;
  auto state = obj.getNativeState(rt);
  auto *nodeState = dynamic_cast<BakeNodeState *>(state.get());
  return nodeState ? nodeState->node() : nullptr;
}

jsi::Value hostError(jsi::Runtime &rt, const std::string &msg, jsi_core::ErrorSource source) {
  const jsi_core::ParsedHostError parsed = jsi_core::parseHostError(msg, source);
  auto ctor = rt.global().getPropertyAsFunction(rt, "Error");
  auto error = ctor.callAsConstructor(rt, jsi::String::createFromUtf8(rt, parsed.message));
  if (parsed.has_code) {
    error.asObject(rt).setProperty(rt, "code", jsi::String::createFromUtf8(rt, parsed.code));
  }
  return error;
}

jsi::JSError makeTypeError(jsi::Runtime &rt, const std::string &msg) {
  jsi::Function ctor = rt.global().getPropertyAsFunction(rt, "TypeError");
  jsi::Value err = ctor.callAsConstructor(rt, jsi::String::createFromUtf8(rt, msg));
  return jsi::JSError(rt, std::move(err));
}

jsi::JSError makeDOMException(jsi::Runtime &rt, const std::string &msg, const char *name) {
  jsi::Value domExVal = rt.global().getProperty(rt, "DOMException");
  if (domExVal.isObject() && domExVal.getObject(rt).isFunction(rt)) {
    jsi::Value err = domExVal.getObject(rt).getFunction(rt).callAsConstructor(
        rt, jsi::String::createFromUtf8(rt, msg), jsi::String::createFromAscii(rt, name));
    return jsi::JSError(rt, std::move(err));
  }
  return jsi::JSError(rt, msg);
}

double toJsNumber(jsi::Runtime &rt, const jsi::Value &v, jsi::Function *toNumberFn) {
  if (v.isNumber()) return v.getNumber();
  if (v.isUndefined()) return std::numeric_limits<double>::quiet_NaN();
  if (v.isNull()) return 0.0;
  if (v.isBool()) return v.getBool() ? 1.0 : 0.0;
  if (v.isBigInt()) {
    throw makeTypeError(rt, "Cannot convert a BigInt value to a number");
  }
  if (v.isSymbol()) {
    throw makeTypeError(rt, "Cannot convert a Symbol value to a number");
  }
  if (toNumberFn) {
    jsi::Value coerced = toNumberFn->call(rt, v);
    return coerced.isNumber() ? coerced.getNumber() : std::numeric_limits<double>::quiet_NaN();
  }
  jsi::Function numFn = rt.global().getPropertyAsFunction(rt, "Number");
  jsi::Value coerced = numFn.call(rt, v);
  return coerced.isNumber() ? coerced.getNumber() : std::numeric_limits<double>::quiet_NaN();
}

std::string valueToLogString(jsi::Runtime &rt, const jsi::Value &v) {
  if (v.isUndefined()) return "undefined";
  if (v.isNull()) return "null";
  if (v.isBool()) return v.getBool() ? "true" : "false";
  if (v.isNumber()) {
    std::ostringstream oss;
    oss << v.getNumber();
    return oss.str();
  }
  if (v.isString()) return v.getString(rt).utf8(rt);
  try {
    return v.toString(rt).utf8(rt);
  } catch (...) {
    return "[object]";
  }
}

bake_jsi_value jsiToValue(jsi::Runtime &rt, const jsi::Value &v, int depth) {
  bake_jsi_value out;
  if (depth > 32 || v.isUndefined()) {
    out.kind = BAKE_JSI_UNDEFINED;
    return out;
  }
  if (v.isNull()) {
    out.kind = BAKE_JSI_NULL;
    return out;
  }
  if (v.isBool()) {
    out.kind = BAKE_JSI_BOOL;
    out.boolean = v.getBool() ? 1 : 0;
    return out;
  }
  if (v.isNumber()) {
    out.kind = BAKE_JSI_NUMBER;
    out.number = v.getNumber();
    return out;
  }
  if (v.isString()) {
    out.kind = BAKE_JSI_STRING;
    out.str = v.getString(rt).utf8(rt);
    return out;
  }
  if (v.isObject()) {
    jsi::Object obj = v.getObject(rt);
    if (obj.isFunction(rt)) {
      out.kind = BAKE_JSI_UNDEFINED;
      return out;
    }
    if (obj.isArray(rt)) {
      out.kind = BAKE_JSI_ARRAY;
      jsi::Array arr = obj.getArray(rt);
      size_t n = arr.size(rt);
      out.items.reserve(n);
      for (size_t i = 0; i < n; ++i) {
        out.items.push_back(jsiToValue(rt, arr.getValueAtIndex(rt, i), depth + 1));
      }
      return out;
    }
    if (obj.isArrayBuffer(rt)) {
      out.kind = BAKE_JSI_BYTES;
      jsi::ArrayBuffer ab = obj.getArrayBuffer(rt);
      size_t n = ab.size(rt);
      if (n > 0) {
        const uint8_t *p = ab.data(rt);
        out.bytes.assign(p, p + n);
      }
      return out;
    }
    // Check ArrayBufferView (Uint8Array, DataView, etc.) without overhead for normal objects
    if (obj.hasProperty(rt, "buffer") && obj.hasProperty(rt, "byteLength")) {
      jsi::Value abCtor = rt.global().getProperty(rt, "ArrayBuffer");
      if (abCtor.isObject()) {
        jsi::Value isViewVal = abCtor.getObject(rt).getProperty(rt, "isView");
        if (isViewVal.isObject() && isViewVal.getObject(rt).isFunction(rt)) {
          jsi::Value isViewRes = isViewVal.getObject(rt).getFunction(rt).call(rt, obj);
          if (isViewRes.isBool() && isViewRes.getBool()) {
            jsi::Value bufVal = obj.getProperty(rt, "buffer");
            if (bufVal.isObject() && bufVal.getObject(rt).isArrayBuffer(rt)) {
              jsi::ArrayBuffer ab = bufVal.getObject(rt).getArrayBuffer(rt);
              size_t total = ab.size(rt);
              jsi::Value offVal = obj.getProperty(rt, "byteOffset");
              jsi::Value lenVal = obj.getProperty(rt, "byteLength");
              size_t off = offVal.isNumber() ? static_cast<size_t>(std::max(0.0, offVal.getNumber())) : 0;
              size_t len = lenVal.isNumber() ? static_cast<size_t>(std::max(0.0, lenVal.getNumber())) : 0;
              if (off <= total && len <= total - off) {
                out.kind = BAKE_JSI_BYTES;
                if (len > 0) {
                  const uint8_t *p = ab.data(rt) + off;
                  out.bytes.assign(p, p + len);
                }
                return out;
              }
            }
          }
        }
      }
    }
    out.kind = BAKE_JSI_OBJECT;
    jsi::Array names = obj.getPropertyNames(rt);
    size_t n = names.size(rt);
    out.keys.reserve(n);
    out.items.reserve(n);
    for (size_t i = 0; i < n; ++i) {
      jsi::String key = names.getValueAtIndex(rt, i).getString(rt);
      std::string key_utf8 = key.utf8(rt);
      jsi::Value prop = obj.getProperty(rt, jsi::PropNameID::forString(rt, key));
      out.keys.push_back(std::move(key_utf8));
      out.items.push_back(jsiToValue(rt, prop, depth + 1));
    }
    return out;
  }
  out.kind = BAKE_JSI_UNDEFINED;
  return out;
}

jsi::Value valueToJsi(jsi::Runtime &rt, const bake_jsi_value *v) {
  if (!v) return jsi::Value::undefined();
  switch (v->kind) {
    case BAKE_JSI_UNDEFINED:
      return jsi::Value::undefined();
    case BAKE_JSI_NULL:
      return jsi::Value::null();
    case BAKE_JSI_BOOL:
      return jsi::Value(v->boolean != 0);
    case BAKE_JSI_NUMBER:
      return jsi::Value(v->number);
    case BAKE_JSI_STRING:
      return jsi::String::createFromUtf8(
          rt, reinterpret_cast<const uint8_t *>(v->str.data()), v->str.size());
    case BAKE_JSI_BYTES: {
      size_t len = v->bytes.size();
      jsi::Function u8Ctor = rt.global().getPropertyAsFunction(rt, "Uint8Array");
      jsi::Value u8Val = u8Ctor.callAsConstructor(rt, static_cast<double>(len));
      if (len > 0) {
        jsi::ArrayBuffer ab =
            u8Val.getObject(rt).getProperty(rt, "buffer").getObject(rt).getArrayBuffer(rt);
        if (ab.size(rt) >= len) {
          std::memcpy(ab.data(rt), v->bytes.data(), len);
        }
      }
      return u8Val;
    }
    case BAKE_JSI_ARRAY: {
      jsi::Array arr(rt, v->items.size());
      for (size_t i = 0; i < v->items.size(); ++i) {
        arr.setValueAtIndex(rt, i, valueToJsi(rt, &v->items[i]));
      }
      return arr;
    }
    case BAKE_JSI_OBJECT: {
      jsi::Object obj(rt);
      size_t n = std::min(v->keys.size(), v->items.size());
      for (size_t i = 0; i < n; ++i) {
        obj.setProperty(
            rt,
            jsi::PropNameID::forUtf8(
                rt, reinterpret_cast<const uint8_t *>(v->keys[i].data()), v->keys[i].size()),
            valueToJsi(rt, &v->items[i]));
      }
      return obj;
    }
  }
  return jsi::Value::undefined();
}

} // namespace bake::detail
