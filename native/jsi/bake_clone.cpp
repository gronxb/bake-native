#ifndef JSI_UNSTABLE
#define JSI_UNSTABLE 1
#endif

#include "bake_clone.h"

#include <cmath>
#include <cstring>
#include <optional>
#include <unordered_map>
#include <unordered_set>

#include <hermes/hermes.h>

namespace bake {

namespace jsi = facebook::jsi;

namespace {

// Conservative depth & node limits keep worker 512 KiB stacks safe and prevent OOM bombs.
constexpr int kMaxCloneDepth = 128;
constexpr size_t kMaxCloneNodes = 500000;

jsi::JSError makeTypeError(jsi::Runtime &rt, const std::string &msg) {
  jsi::Function ctor = rt.global().getPropertyAsFunction(rt, "TypeError");
  jsi::Value err = ctor.callAsConstructor(rt, jsi::String::createFromUtf8(rt, msg));
  return jsi::JSError(rt, std::move(err));
}

jsi::JSError makeDataCloneError(jsi::Runtime &rt, const std::string &msg) {
  jsi::Value domExVal = rt.global().getProperty(rt, "DOMException");
  if (domExVal.isObject() && domExVal.getObject(rt).isFunction(rt)) {
    jsi::Value err = domExVal.getObject(rt).getFunction(rt).callAsConstructor(
        rt,
        jsi::String::createFromUtf8(rt, msg),
        jsi::String::createFromAscii(rt, "DataCloneError"));
    return jsi::JSError(rt, std::move(err));
  }
  jsi::Function errCtor = rt.global().getPropertyAsFunction(rt, "Error");
  jsi::Value err = errCtor.callAsConstructor(rt, jsi::String::createFromUtf8(rt, msg));
  err.asObject(rt).setProperty(rt, "name", jsi::String::createFromAscii(rt, "DataCloneError"));
  return jsi::JSError(rt, std::move(err));
}

bool typedArrayKindFromTag(const std::string &tag, TypedArrayKind *out) {
  if (tag == "Int8Array") { *out = TypedArrayKind::Int8; return true; }
  if (tag == "Uint8Array") { *out = TypedArrayKind::Uint8; return true; }
  if (tag == "Uint8ClampedArray") { *out = TypedArrayKind::Uint8Clamped; return true; }
  if (tag == "Int16Array") { *out = TypedArrayKind::Int16; return true; }
  if (tag == "Uint16Array") { *out = TypedArrayKind::Uint16; return true; }
  if (tag == "Int32Array") { *out = TypedArrayKind::Int32; return true; }
  if (tag == "Uint32Array") { *out = TypedArrayKind::Uint32; return true; }
  if (tag == "Float16Array") { *out = TypedArrayKind::Float16; return true; }
  if (tag == "Float32Array") { *out = TypedArrayKind::Float32; return true; }
  if (tag == "Float64Array") { *out = TypedArrayKind::Float64; return true; }
  if (tag == "BigInt64Array") { *out = TypedArrayKind::BigInt64; return true; }
  if (tag == "BigUint64Array") { *out = TypedArrayKind::BigUint64; return true; }
  if (tag == "DataView") { *out = TypedArrayKind::DataView; return true; }
  return false;
}

const char *typedArrayCtorName(TypedArrayKind kind) {
  switch (kind) {
    case TypedArrayKind::Int8: return "Int8Array";
    case TypedArrayKind::Uint8: return "Uint8Array";
    case TypedArrayKind::Uint8Clamped: return "Uint8ClampedArray";
    case TypedArrayKind::Int16: return "Int16Array";
    case TypedArrayKind::Uint16: return "Uint16Array";
    case TypedArrayKind::Int32: return "Int32Array";
    case TypedArrayKind::Uint32: return "Uint32Array";
    case TypedArrayKind::Float16: return "Float16Array";
    case TypedArrayKind::Float32: return "Float32Array";
    case TypedArrayKind::Float64: return "Float64Array";
    case TypedArrayKind::BigInt64: return "BigInt64Array";
    case TypedArrayKind::BigUint64: return "BigUint64Array";
    case TypedArrayKind::DataView: return "DataView";
  }
  return "Uint8Array";
}

size_t typedArrayElementSize(TypedArrayKind kind) {
  switch (kind) {
    case TypedArrayKind::Int8:
    case TypedArrayKind::Uint8:
    case TypedArrayKind::Uint8Clamped:
    case TypedArrayKind::DataView:
      return 1;
    case TypedArrayKind::Int16:
    case TypedArrayKind::Uint16:
    case TypedArrayKind::Float16:
      return 2;
    case TypedArrayKind::Int32:
    case TypedArrayKind::Uint32:
    case TypedArrayKind::Float32:
      return 4;
    case TypedArrayKind::Float64:
    case TypedArrayKind::BigInt64:
    case TypedArrayKind::BigUint64:
      return 8;
  }
  return 1;
}

const char *allowedErrorCtorName(const std::u16string &name) {
  if (name == u"Error") return "Error";
  if (name == u"EvalError") return "EvalError";
  if (name == u"RangeError") return "RangeError";
  if (name == u"ReferenceError") return "ReferenceError";
  if (name == u"SyntaxError") return "SyntaxError";
  if (name == u"TypeError") return "TypeError";
  if (name == u"URIError") return "URIError";
  if (name == u"AggregateError") return "AggregateError";
  return "Error";
}

std::u16string asciiToU16(const char *s) {
  std::u16string out;
  if (!s) return out;
  while (*s) {
    out.push_back(static_cast<char16_t>(static_cast<unsigned char>(*s++)));
  }
  return out;
}

bool isJsTruthy(jsi::Runtime &rt, const jsi::Value &v) {
  if (v.isUndefined() || v.isNull()) return false;
  if (v.isBool()) return v.getBool();
  if (v.isNumber()) {
    double d = v.getNumber();
    return d != 0.0 && !std::isnan(d);
  }
  if (v.isString()) return v.getString(rt).length(rt) != 0;
  if (v.isBigInt()) return v.getBigInt(rt).toString(rt, 10).utf8(rt) != "0";
  return true;
}

bool readBoundedSize(const jsi::Value &v, size_t max_val, size_t *out) {
  if (!v.isNumber()) return false;
  double d = v.getNumber();
  if (!std::isfinite(d) || d < 0.0 || d > static_cast<double>(max_val)) return false;
  *out = static_cast<size_t>(d);
  return true;
}

bool isRevokedProxyError(const jsi::JSError &err) {
  const std::string &msg = err.getMessage();
  return msg.find("revoked") != std::string::npos ||
         msg.find("Revoked") != std::string::npos ||
         msg.find("Proxy") != std::string::npos;
}

std::u16string toEcmaStringU16(jsi::Runtime &rt, const jsi::Value &v) {
  if (v.isSymbol()) {
    throw makeTypeError(rt, "Cannot convert a Symbol value to a string");
  }
  if (v.isString()) {
    return v.getString(rt).utf16(rt);
  }
  return v.toString(rt).utf16(rt);
}

std::string getToStringTag(jsi::Runtime &rt, const jsi::Object &obj) {
  jsi::Value symCtorVal = rt.global().getProperty(rt, "Symbol");
  if (!symCtorVal.isObject()) return {};
  jsi::Value tagSym = symCtorVal.getObject(rt).getProperty(rt, "toStringTag");
  if (!tagSym.isSymbol()) return {};
  jsi::Value tagVal = obj.getProperty(rt, jsi::PropNameID::forSymbol(rt, tagSym.getSymbol(rt)));
  if (tagVal.isString()) return tagVal.getString(rt).utf8(rt);
  return {};
}

class Serializer {
public:
  Serializer(jsi::Runtime &rt, CloneGraph &out)
      : rt_(rt),
        out_(out),
        ihermes_(jsi::castInterface<facebook::hermes::IHermes>(&rt)) {
    jsi::Object g = rt_.global();
    auto loadCtor = [&](const char *name) -> std::optional<jsi::Function> {
      jsi::Value v = g.getProperty(rt_, name);
      if (v.isObject() && v.getObject(rt_).isFunction(rt_)) {
        return v.getObject(rt_).getFunction(rt_);
      }
      return std::nullopt;
    };
    auto loadProtoFn = [&](const std::optional<jsi::Function> &ctor, const char *method)
        -> std::optional<jsi::Function> {
      if (!ctor) return std::nullopt;
      jsi::Value protoVal = ctor->getProperty(rt_, "prototype");
      if (!protoVal.isObject()) return std::nullopt;
      jsi::Value fnVal = protoVal.getObject(rt_).getProperty(rt_, method);
      if (fnVal.isObject() && fnVal.getObject(rt_).isFunction(rt_)) {
        return fnVal.getObject(rt_).getFunction(rt_);
      }
      return std::nullopt;
    };
    auto loadProtoGetter = [&](const jsi::Value &protoVal, const jsi::Value &keyVal)
        -> std::optional<jsi::Function> {
      if (!object_ctor_ || !object_get_own_prop_desc_ || !protoVal.isObject()) return std::nullopt;
      jsi::Value desc = object_get_own_prop_desc_->callWithThis(rt_, *object_ctor_, protoVal, keyVal);
      if (desc.isObject()) {
        jsi::Value getter = desc.getObject(rt_).getProperty(rt_, "get");
        if (getter.isObject() && getter.getObject(rt_).isFunction(rt_)) {
          return getter.getObject(rt_).getFunction(rt_);
        }
      }
      return std::nullopt;
    };
    auto loadCtorProtoGetter = [&](const std::optional<jsi::Function> &ctor, const char *prop)
        -> std::optional<jsi::Function> {
      if (!ctor) return std::nullopt;
      jsi::Value protoVal = ctor->getProperty(rt_, "prototype");
      return loadProtoGetter(protoVal, jsi::String::createFromAscii(rt_, prop));
    };

    object_ctor_ = loadCtor("Object");
    if (object_ctor_) {
      jsi::Value keysVal = object_ctor_->getProperty(rt_, "keys");
      if (keysVal.isObject() && keysVal.getObject(rt_).isFunction(rt_)) {
        object_keys_ = keysVal.getObject(rt_).getFunction(rt_);
      }
      jsi::Value gopdVal = object_ctor_->getProperty(rt_, "getOwnPropertyDescriptor");
      if (gopdVal.isObject() && gopdVal.getObject(rt_).isFunction(rt_)) {
        object_get_own_prop_desc_ = gopdVal.getObject(rt_).getFunction(rt_);
      }
      object_has_own_prop_ = loadProtoFn(object_ctor_, "hasOwnProperty");
      object_to_string_ = loadProtoFn(object_ctor_, "toString");
      jsi::Value gpoVal = object_ctor_->getProperty(rt_, "getPrototypeOf");
      if (gpoVal.isObject() && gpoVal.getObject(rt_).isFunction(rt_)) {
        object_get_prototype_of_ = gpoVal.getObject(rt_).getFunction(rt_);
      }
      if (object_get_prototype_of_ && object_get_own_prop_desc_) {
        jsi::Value u8Ctor = g.getProperty(rt_, "Uint8Array");
        jsi::Value symVal = g.getProperty(rt_, "Symbol");
        if (u8Ctor.isObject()) {
          jsi::Value u8Proto = u8Ctor.getObject(rt_).getProperty(rt_, "prototype");
          if (u8Proto.isObject()) {
            jsi::Value taProto = object_get_prototype_of_->callWithThis(
                rt_, *object_ctor_, u8Proto);
            if (taProto.isObject()) {
              if (symVal.isObject()) {
                jsi::Value tagSym = symVal.getObject(rt_).getProperty(rt_, "toStringTag");
                if (tagSym.isSymbol()) {
                  typed_array_tag_getter_ = loadProtoGetter(taProto, tagSym);
                }
              }
              typed_array_buffer_getter_ = loadProtoGetter(taProto, jsi::String::createFromAscii(rt_, "buffer"));
              typed_array_byte_offset_getter_ =
                  loadProtoGetter(taProto, jsi::String::createFromAscii(rt_, "byteOffset"));
              typed_array_byte_length_getter_ =
                  loadProtoGetter(taProto, jsi::String::createFromAscii(rt_, "byteLength"));
            }
          }
        }
      }
    }
    array_ctor_ = loadCtor("Array");
    if (array_ctor_) {
      jsi::Value isArrVal = array_ctor_->getProperty(rt_, "isArray");
      if (isArrVal.isObject() && isArrVal.getObject(rt_).isFunction(rt_)) {
        array_is_array_ = isArrVal.getObject(rt_).getFunction(rt_);
      }
    }
    date_ctor_ = loadCtor("Date");
    date_proto_get_time_ = loadProtoFn(date_ctor_, "getTime");
    regexp_ctor_ = loadCtor("RegExp");
    if (regexp_ctor_) {
      jsi::Value rp = regexp_ctor_->getProperty(rt_, "prototype");
      if (rp.isObject()) regexp_proto_ = rp.getObject(rt_);
    }
    regexp_source_getter_ = loadCtorProtoGetter(regexp_ctor_, "source");
    regexp_flags_getter_ = loadCtorProtoGetter(regexp_ctor_, "flags");
    static constexpr const char *kFlagProps[] = {
        "hasIndices", "global", "ignoreCase", "multiline", "dotAll", "unicode", "unicodeSets", "sticky"};
    static constexpr char16_t kFlagChars[] = {u'd', u'g', u'i', u'm', u's', u'u', u'v', u'y'};
    for (size_t fi = 0; fi < 8; ++fi) {
      if (auto getter = loadCtorProtoGetter(regexp_ctor_, kFlagProps[fi])) {
        regexp_flag_getters_.emplace_back(kFlagChars[fi], std::move(*getter));
      }
    }
    map_ctor_ = loadCtor("Map");
    map_size_getter_ = loadCtorProtoGetter(map_ctor_, "size");
    map_proto_for_each_ = loadProtoFn(map_ctor_, "forEach");
    set_ctor_ = loadCtor("Set");
    set_size_getter_ = loadCtorProtoGetter(set_ctor_, "size");
    set_proto_for_each_ = loadProtoFn(set_ctor_, "forEach");
    error_ctor_ = loadCtor("Error");
    if (error_ctor_) {
      jsi::Value isErrVal = error_ctor_->getProperty(rt_, "isError");
      if (isErrVal.isObject() && isErrVal.getObject(rt_).isFunction(rt_)) {
        error_is_error_ = isErrVal.getObject(rt_).getFunction(rt_);
      }
    }
    aggregate_error_ctor_ = loadCtor("AggregateError");
    dom_exception_ctor_ = loadCtor("DOMException");
    dom_ex_name_getter_ = loadCtorProtoGetter(dom_exception_ctor_, "name");
    dom_ex_message_getter_ = loadCtorProtoGetter(dom_exception_ctor_, "message");
    dataview_ctor_ = loadCtor("DataView");
    dataview_buffer_getter_ = loadCtorProtoGetter(dataview_ctor_, "buffer");
    dataview_byte_offset_getter_ = loadCtorProtoGetter(dataview_ctor_, "byteOffset");
    dataview_byte_length_getter_ = loadCtorProtoGetter(dataview_ctor_, "byteLength");
    boolean_ctor_ = loadCtor("Boolean");
    boolean_value_of_ = loadProtoFn(boolean_ctor_, "valueOf");
    number_ctor_ = loadCtor("Number");
    number_value_of_ = loadProtoFn(number_ctor_, "valueOf");
    string_ctor_ = loadCtor("String");
    string_value_of_ = loadProtoFn(string_ctor_, "valueOf");
    bigint_ctor_ = loadCtor("BigInt");
    bigint_value_of_ = loadProtoFn(bigint_ctor_, "valueOf");
    symbol_ctor_ = loadCtor("Symbol");
    symbol_value_of_ = loadProtoFn(symbol_ctor_, "valueOf");
    weakmap_ctor_ = loadCtor("WeakMap");
    weakmap_has_ = loadProtoFn(weakmap_ctor_, "has");
    weakset_ctor_ = loadCtor("WeakSet");
    weakset_has_ = loadProtoFn(weakset_ctor_, "has");
    promise_ctor_ = loadCtor("Promise");
    promise_then_ = loadProtoFn(promise_ctor_, "then");
    weakref_ctor_ = loadCtor("WeakRef");
    weakref_deref_ = loadProtoFn(weakref_ctor_, "deref");
    finalization_registry_ctor_ = loadCtor("FinalizationRegistry");
    fr_unregister_ = loadProtoFn(finalization_registry_ctor_, "unregister");
    probe_obj_ = jsi::Object(rt_);
    noop_fn_ = jsi::Function::createFromHostFunction(
        rt_,
        jsi::PropNameID::forAscii(rt_, "_cloneNoop"),
        0,
        [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
          return jsi::Value::undefined();
        });
    if (promise_ctor_ && promise_then_ && object_ctor_) {
      jsi::Value createFn = object_ctor_->getProperty(rt_, "create");
      jsi::Value pProto = promise_ctor_->getProperty(rt_, "prototype");
      if (createFn.isObject() && createFn.getObject(rt_).isFunction(rt_) && pProto.isObject()) {
        jsi::Value fake = createFn.getObject(rt_).getFunction(rt_).callWithThis(rt_, *object_ctor_, pProto);
        if (fake.isObject()) {
          try {
            promise_then_->callWithThis(
                rt_, fake.getObject(rt_), jsi::Value(rt_, *noop_fn_), jsi::Value(rt_, *noop_fn_));
            promise_then_is_strict_brand_ = false;
          } catch (const jsi::JSError &) {
            promise_then_is_strict_brand_ = true;
          }
        }
      }
    }
    ab_ctor_ = loadCtor("ArrayBuffer");
    if (ab_ctor_) {
      jsi::Value isViewVal = ab_ctor_->getProperty(rt_, "isView");
      if (isViewVal.isObject() && isViewVal.getObject(rt_).isFunction(rt_)) {
        ab_is_view_ = isViewVal.getObject(rt_).getFunction(rt_);
      }
      ab_proto_transfer_ = loadProtoFn(ab_ctor_, "transfer");
    }
  }

  void collectTransfers(const jsi::Value *transfer_list, bool allow_array_transfer) {
    if (!transfer_list || transfer_list->isUndefined() || transfer_list->isNull()) return;
    if (!transfer_list->isObject()) {
      throw makeTypeError(
          rt_, "Failed to execute 'structuredClone': options must be an object.");
    }
    jsi::Object obj = transfer_list->getObject(rt_);
    jsi::Value seqVal = jsi::Value::undefined();
    if (allow_array_transfer && obj.isArray(rt_)) {
      // Support Worker.postMessage(msg, [ab]) directly alongside { transfer: iterable }.
      seqVal = jsi::Value(rt_, obj);
    } else {
      jsi::Value inner = obj.getProperty(rt_, "transfer");
      if (inner.isUndefined()) return;
      if (!inner.isObject()) {
        throw makeTypeError(
            rt_, "Failed to read the 'transfer' property: The provided value cannot be converted to a sequence.");
      }
      seqVal = std::move(inner);
    }

    jsi::Object seqObj = seqVal.getObject(rt_);
    std::vector<jsi::Value> items;
    if (seqObj.isArray(rt_)) {
      jsi::Array arr = seqObj.getArray(rt_);
      size_t len = arr.size(rt_);
      if (len > kMaxCloneNodes) {
        throw makeDataCloneError(rt_, "Transfer list exceeds maximum size.");
      }
      items.reserve(len);
      for (size_t i = 0; i < len; ++i) {
        items.push_back(arr.getValueAtIndex(rt_, i));
      }
    } else {
      jsi::Value symCtorVal = rt_.global().getProperty(rt_, "Symbol");
      if (!symCtorVal.isObject()) {
        throw makeTypeError(rt_, "Transfer list is not iterable.");
      }
      jsi::Value iterSym = symCtorVal.getObject(rt_).getProperty(rt_, "iterator");
      if (!iterSym.isSymbol()) {
        throw makeTypeError(rt_, "Transfer list is not iterable.");
      }
      jsi::Value iterMethod =
          seqObj.getProperty(rt_, jsi::PropNameID::forSymbol(rt_, iterSym.getSymbol(rt_)));
      if (!iterMethod.isObject() || !iterMethod.getObject(rt_).isFunction(rt_)) {
        throw makeTypeError(rt_, "Transfer list is not iterable.");
      }
      jsi::Value iterVal = iterMethod.getObject(rt_).getFunction(rt_).callWithThis(rt_, seqObj);
      if (!iterVal.isObject()) {
        throw makeTypeError(rt_, "Transfer list iterator did not return an object.");
      }
      jsi::Object iter = iterVal.getObject(rt_);
      jsi::Value nextVal = iter.getProperty(rt_, "next");
      if (!nextVal.isObject() || !nextVal.getObject(rt_).isFunction(rt_)) {
        throw makeTypeError(rt_, "Transfer list iterator has no callable next() method.");
      }
      jsi::Function nextFn = nextVal.getObject(rt_).getFunction(rt_);
      while (true) {
        jsi::Value stepVal = nextFn.callWithThis(rt_, iter);
        if (!stepVal.isObject()) {
          throw makeTypeError(rt_, "Transfer list iterator result is not an object.");
        }
        jsi::Object step = stepVal.getObject(rt_);
        if (isJsTruthy(rt_, step.getProperty(rt_, "done"))) {
          break;
        }
        if (items.size() >= kMaxCloneNodes) {
          throw makeDataCloneError(rt_, "Transfer list exceeds maximum size.");
        }
        items.push_back(step.getProperty(rt_, "value"));
      }
    }

    // WebIDL sequence<object>: validate all entries are objects BEFORE DataCloneError checks.
    for (const auto &item : items) {
      if (!item.isObject()) {
        throw makeTypeError(rt_, "Transfer list entry must be an object.");
      }
    }
    std::unordered_set<uint64_t> seen_ids;
    for (const auto &item : items) {
      if (!item.getObject(rt_).isArrayBuffer(rt_)) {
        throw makeDataCloneError(rt_, "Transfer list contains a non-transferable object.");
      }
      jsi::ArrayBuffer ab = item.getObject(rt_).getArrayBuffer(rt_);
      if (ab.detached(rt_)) {
        throw makeDataCloneError(rt_, "Cannot transfer a detached ArrayBuffer.");
      }
      uint64_t uid = objectId(ab);
      if (uid != 0) {
        if (!seen_ids.insert(uid).second) {
          throw makeDataCloneError(rt_, "Transfer list contains duplicate ArrayBuffer.");
        }
      } else {
        for (const auto &prev : transferred_buffers_) {
          if (jsi::Object::strictEquals(rt_, prev, ab)) {
            throw makeDataCloneError(rt_, "Transfer list contains duplicate ArrayBuffer.");
          }
        }
      }
      transferred_buffers_.push_back(std::move(ab));
    }
  }

  uint32_t serialize(const jsi::Value &val, int depth) {
    if (depth > kMaxCloneDepth) {
      throw makeDataCloneError(rt_, "Maximum structured clone depth exceeded.");
    }
    if (out_.nodes.size() >= kMaxCloneNodes) {
      throw makeDataCloneError(rt_, "Maximum structured clone size exceeded.");
    }
    if (val.isUndefined()) {
      return pushPrimitive(CloneKind::Undefined);
    }
    if (val.isNull()) {
      return pushPrimitive(CloneKind::Null);
    }
    if (val.isBool()) {
      uint32_t idx = pushPrimitive(CloneKind::Bool);
      out_.nodes[idx].boolean = val.getBool();
      return idx;
    }
    if (val.isNumber()) {
      uint32_t idx = pushPrimitive(CloneKind::Number);
      out_.nodes[idx].number = val.getNumber();
      return idx;
    }
    if (val.isString()) {
      uint32_t idx = pushPrimitive(CloneKind::String);
      out_.nodes[idx].str = val.getString(rt_).utf16(rt_);
      return idx;
    }
    if (val.isBigInt()) {
      uint32_t idx = pushPrimitive(CloneKind::BigInt);
      out_.nodes[idx].bigint_str = val.getBigInt(rt_).toString(rt_, 10).utf8(rt_);
      return idx;
    }
    if (val.isSymbol()) {
      throw makeDataCloneError(rt_, "Symbol could not be cloned.");
    }
    if (!val.isObject()) {
      throw makeDataCloneError(rt_, "Value could not be cloned.");
    }

    jsi::Object obj = val.getObject(rt_);
    if (obj.isFunction(rt_)) {
      throw makeDataCloneError(rt_, "Function could not be cloned.");
    }
    if (obj.hasNativeState(rt_) || obj.isHostObject(rt_)) {
      throw makeDataCloneError(rt_, "Native host object could not be cloned.");
    }

    if (auto existing = findSeen(obj); existing.has_value()) {
      return *existing;
    }

    // Detect revoked Proxy before any prototype/brand checks throw TypeError.
    if (object_ctor_ && object_get_prototype_of_) {
      try {
        object_get_prototype_of_->callWithThis(rt_, *object_ctor_, val);
      } catch (const jsi::JSError &err) {
        if (isRevokedProxyError(err)) {
          throw makeDataCloneError(rt_, "Revoked Proxy could not be cloned.");
        }
        throw;
      }
    }

    if (obj.isArrayBuffer(rt_)) {
      jsi::ArrayBuffer ab = obj.getArrayBuffer(rt_);
      uint32_t buf_idx = captureBuffer(ab);
      uint32_t idx = allocNode(CloneKind::ArrayBuffer, obj);
      out_.nodes[idx].buffer_idx = buf_idx;
      return idx;
    }

    if (ab_ctor_ && ab_is_view_) {
      jsi::Value check = ab_is_view_->callWithThis(rt_, *ab_ctor_, val);
      if (check.isBool() && check.getBool()) {
        std::string tag;
        bool is_dataview = false;
        if (typed_array_tag_getter_) {
          jsi::Value tv = typed_array_tag_getter_->callWithThis(rt_, obj);
          if (tv.isString()) tag = tv.getString(rt_).utf8(rt_);
        }
        if (tag.empty()) {
          if (dataview_buffer_getter_) {
            try {
              jsi::Value dvBuf = dataview_buffer_getter_->callWithThis(rt_, obj);
              if (dvBuf.isObject() && dvBuf.getObject(rt_).isArrayBuffer(rt_)) {
                tag = "DataView";
                is_dataview = true;
              }
            } catch (const jsi::JSError &) {
            }
          }
          if (tag.empty()) {
            if (dataview_ctor_ && obj.instanceOf(rt_, *dataview_ctor_)) {
              tag = "DataView";
              is_dataview = true;
            } else {
              tag = getToStringTag(rt_, obj);
            }
          }
        }
        TypedArrayKind tk = TypedArrayKind::Uint8;
        if (tag.empty()) {
          jsi::Value ctor = obj.getProperty(rt_, "constructor");
          if (ctor.isObject()) {
            jsi::Value name = ctor.getObject(rt_).getProperty(rt_, "name");
            if (name.isString()) tag = name.getString(rt_).utf8(rt_);
          }
        }
        if (!typedArrayKindFromTag(tag, &tk)) {
          throw makeDataCloneError(rt_, "Unsupported ArrayBufferView type: " + tag);
        }
        if (tk == TypedArrayKind::DataView) is_dataview = true;

        // Always read buffer/byteOffset/byteLength via intrinsic prototype getters so
        // spoofed own getters on a TypedArray or DataView cannot lie or crash C++.
        const auto &bufGetter = is_dataview ? dataview_buffer_getter_ : typed_array_buffer_getter_;
        const auto &offGetter = is_dataview ? dataview_byte_offset_getter_ : typed_array_byte_offset_getter_;
        const auto &lenGetter = is_dataview ? dataview_byte_length_getter_ : typed_array_byte_length_getter_;

        jsi::Value bufVal = bufGetter
            ? bufGetter->callWithThis(rt_, obj)
            : obj.getProperty(rt_, "buffer");
        if (!bufVal.isObject() || !bufVal.getObject(rt_).isArrayBuffer(rt_)) {
          throw makeDataCloneError(rt_, "ArrayBufferView has invalid buffer.");
        }
        jsi::ArrayBuffer ab = bufVal.getObject(rt_).getArrayBuffer(rt_);
        if (ab.detached(rt_)) {
          throw makeDataCloneError(rt_, "Cannot clone an ArrayBufferView backed by a detached ArrayBuffer.");
        }
        size_t ab_size = ab.size(rt_);
        size_t byte_offset = 0;
        size_t byte_length = 0;
        jsi::Value offVal = offGetter
            ? offGetter->callWithThis(rt_, obj)
            : obj.getProperty(rt_, "byteOffset");
        jsi::Value lenVal = lenGetter
            ? lenGetter->callWithThis(rt_, obj)
            : obj.getProperty(rt_, "byteLength");
        if (!readBoundedSize(offVal, ab_size, &byte_offset) ||
            !readBoundedSize(lenVal, ab_size - byte_offset, &byte_length)) {
          throw makeDataCloneError(rt_, "ArrayBufferView has out-of-range byteOffset or byteLength.");
        }
        uint32_t buf_idx = captureBuffer(ab);
        uint32_t idx = allocNode(CloneKind::TypedArray, obj);
        out_.nodes[idx].typed_kind = tk;
        out_.nodes[idx].buffer_idx = buf_idx;
        out_.nodes[idx].byte_offset = byte_offset;
        out_.nodes[idx].byte_length = byte_length;
        return idx;
      }
    }

    // Boxed primitives (Boolean, Number, String, BigInt) and boxed Symbol (DataCloneError),
    // detected via intrinsic valueOf brand checks (works even if prototype was mutated).
    if (symbol_value_of_) {
      bool is_boxed_sym = false;
      try {
        jsi::Value prim = symbol_value_of_->callWithThis(rt_, obj);
        if (prim.isSymbol()) is_boxed_sym = true;
      } catch (const jsi::JSError &) {
      }
      if (is_boxed_sym) {
        throw makeDataCloneError(rt_, "Symbol object could not be cloned.");
      }
    }
    if (boolean_value_of_) {
      try {
        jsi::Value prim = boolean_value_of_->callWithThis(rt_, obj);
        if (prim.isBool()) {
          uint32_t idx = allocNode(CloneKind::BoxedBool, obj);
          out_.nodes[idx].boolean = prim.getBool();
          return idx;
        }
      } catch (const jsi::JSError &) {
      }
    }
    if (number_value_of_) {
      try {
        jsi::Value prim = number_value_of_->callWithThis(rt_, obj);
        if (prim.isNumber()) {
          uint32_t idx = allocNode(CloneKind::BoxedNumber, obj);
          out_.nodes[idx].number = prim.getNumber();
          return idx;
        }
      } catch (const jsi::JSError &) {
      }
    }
    if (string_value_of_) {
      try {
        jsi::Value prim = string_value_of_->callWithThis(rt_, obj);
        if (prim.isString()) {
          uint32_t idx = allocNode(CloneKind::BoxedString, obj);
          out_.nodes[idx].str = prim.getString(rt_).utf16(rt_);
          return idx;
        }
      } catch (const jsi::JSError &) {
      }
    }
    if (bigint_value_of_) {
      try {
        jsi::Value prim = bigint_value_of_->callWithThis(rt_, obj);
        if (prim.isBigInt()) {
          uint32_t idx = allocNode(CloneKind::BoxedBigInt, obj);
          out_.nodes[idx].bigint_str = prim.getBigInt(rt_).toString(rt_, 10).utf8(rt_);
          return idx;
        }
      } catch (const jsi::JSError &) {
      }
    }

    if (date_proto_get_time_) {
      bool valid_date = false;
      double ms_val = 0.0;
      try {
        jsi::Value ms = date_proto_get_time_->callWithThis(rt_, obj);
        ms_val = ms.isNumber() ? ms.getNumber() : 0.0;
        valid_date = true;
      } catch (const jsi::JSError &) {
      }
      if (valid_date) {
        uint32_t idx = allocNode(CloneKind::Date, obj);
        out_.nodes[idx].number = ms_val;
        return idx;
      }
    }

    if (regexp_source_getter_ &&
        (!regexp_proto_ || !jsi::Object::strictEquals(rt_, obj, *regexp_proto_))) {
      bool valid_regexp = false;
      std::u16string src_u16;
      std::u16string flags_u16;
      try {
        jsi::Value src = regexp_source_getter_->callWithThis(rt_, obj);
        if (src.isString()) {
          src_u16 = src.getString(rt_).utf16(rt_);
          if (!regexp_flag_getters_.empty()) {
            for (const auto &fg : regexp_flag_getters_) {
              jsi::Value fv = fg.second.callWithThis(rt_, obj);
              if (fv.isBool() && fv.getBool()) {
                flags_u16.push_back(fg.first);
              }
            }
          } else {
            jsi::Value flags = regexp_flags_getter_
                ? regexp_flags_getter_->callWithThis(rt_, obj)
                : obj.getProperty(rt_, "flags");
            if (flags.isString()) flags_u16 = flags.getString(rt_).utf16(rt_);
          }
          valid_regexp = true;
        }
      } catch (const jsi::JSError &) {
      }
      if (valid_regexp) {
        uint32_t idx = allocNode(CloneKind::RegExp, obj);
        out_.nodes[idx].str = std::move(src_u16);
        out_.nodes[idx].str2 = std::move(flags_u16);
        return idx;
      }
    }

    if (map_size_getter_ && map_proto_for_each_) {
      bool valid_map = false;
      try {
        map_size_getter_->callWithThis(rt_, obj);
        valid_map = true;
      } catch (const jsi::JSError &) {
      }
      if (valid_map) {
        uint32_t idx = allocNode(CloneKind::Map, obj);
        std::vector<std::pair<uint32_t, uint32_t>> entries;
        jsi::Function cb = jsi::Function::createFromHostFunction(
            rt_,
            jsi::PropNameID::forAscii(rt_, "_cloneMap"),
            2,
            [this, &entries, depth](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
              if (count >= 2) {
                uint32_t k = serialize(args[1], depth + 1);
                uint32_t v = serialize(args[0], depth + 1);
                entries.emplace_back(k, v);
              }
              return jsi::Value::undefined();
            });
        map_proto_for_each_->callWithThis(rt_, obj, cb);
        out_.nodes[idx].entries = std::move(entries);
        return idx;
      }
    }

    if (set_size_getter_ && set_proto_for_each_) {
      bool valid_set = false;
      try {
        set_size_getter_->callWithThis(rt_, obj);
        valid_set = true;
      } catch (const jsi::JSError &) {
      }
      if (valid_set) {
        uint32_t idx = allocNode(CloneKind::Set, obj);
        std::vector<uint32_t> items;
        jsi::Function cb = jsi::Function::createFromHostFunction(
            rt_,
            jsi::PropNameID::forAscii(rt_, "_cloneSet"),
            1,
            [this, &items, depth](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
              if (count >= 1) {
                items.push_back(serialize(args[0], depth + 1));
              }
              return jsi::Value::undefined();
            });
        set_proto_for_each_->callWithThis(rt_, obj, cb);
        out_.nodes[idx].children = std::move(items);
        return idx;
      }
    }

    if (dom_exception_ctor_ && obj.instanceOf(rt_, *dom_exception_ctor_)) {
      bool valid_dom_ex = false;
      std::u16string name_u16 = u"Error";
      std::u16string msg_u16;
      try {
        jsi::Value nameVal = dom_ex_name_getter_
            ? dom_ex_name_getter_->callWithThis(rt_, obj)
            : obj.getProperty(rt_, "name");
        jsi::Value msgVal = dom_ex_message_getter_
            ? dom_ex_message_getter_->callWithThis(rt_, obj)
            : obj.getProperty(rt_, "message");
        if (nameVal.isString()) name_u16 = nameVal.getString(rt_).utf16(rt_);
        if (msgVal.isString()) msg_u16 = msgVal.getString(rt_).utf16(rt_);
        valid_dom_ex = true;
      } catch (const jsi::JSError &) {
      }
      if (valid_dom_ex) {
        uint32_t idx = allocNode(CloneKind::DOMException, obj);
        out_.nodes[idx].str2 = std::move(name_u16);
        out_.nodes[idx].str = std::move(msg_u16);
        jsi::Value stack = obj.getProperty(rt_, "stack");
        if (stack.isString()) {
          out_.nodes[idx].str3 = stack.getString(rt_).utf16(rt_);
        }
        if (object_ctor_ && object_get_own_prop_desc_) {
          jsi::Value causeDesc = object_get_own_prop_desc_->callWithThis(
              rt_, *object_ctor_, val, jsi::String::createFromAscii(rt_, "cause"));
          if (causeDesc.isObject()) {
            jsi::Value causeVal = obj.getProperty(rt_, "cause");
            uint32_t causeIdx = serialize(causeVal, depth + 1);
            out_.nodes[idx].has_cause = true;
            out_.nodes[idx].cause_idx = causeIdx;
          }
        }
        return idx;
      }
    }

    if (isErrorInstance(val, obj)) {
      jsi::Value name = obj.getProperty(rt_, "name");
      std::u16string nameStr = name.isUndefined()
          ? std::u16string(u"Error")
          : toEcmaStringU16(rt_, name);
      const char *standardCtor = allowedErrorCtorName(nameStr);

      // Own data descriptor for .message (do not copy inherited Error.prototype.message).
      bool has_message = false;
      std::u16string msgStr;
      if (object_ctor_ && object_get_own_prop_desc_) {
        jsi::Value msgDesc = object_get_own_prop_desc_->callWithThis(
            rt_, *object_ctor_, val, jsi::String::createFromAscii(rt_, "message"));
        if (msgDesc.isObject()) {
          jsi::Object d = msgDesc.getObject(rt_);
          bool hasValKey = object_has_own_prop_
              ? isJsTruthy(rt_, object_has_own_prop_->callWithThis(rt_, d, jsi::String::createFromAscii(rt_, "value")))
              : d.hasProperty(rt_, "value");
          if (hasValKey) {
            jsi::Value mv = d.getProperty(rt_, "value");
            has_message = true;
            msgStr = toEcmaStringU16(rt_, mv);
          }
        }
      } else {
        jsi::Value msg = obj.getProperty(rt_, "message");
        if (msg.isString()) {
          has_message = true;
          msgStr = msg.getString(rt_).utf16(rt_);
        }
      }

      // Stack is read via [[Get]] so user getters propagate errors.
      jsi::Value stack = obj.getProperty(rt_, "stack");
      std::u16string stackStr = stack.isString() ? stack.getString(rt_).utf16(rt_) : std::u16string();

      uint32_t idx = allocNode(CloneKind::Error, obj);
      out_.nodes[idx].str2 = asciiToU16(standardCtor);
      out_.nodes[idx].str3 = std::move(stackStr);
      out_.nodes[idx].has_message = has_message;
      out_.nodes[idx].str = std::move(msgStr);

      // AggregateError: clone own .errors property only when standard name is AggregateError.
      if (std::strcmp(standardCtor, "AggregateError") == 0) {
        bool has_own_errors = true;
        if (object_ctor_ && object_get_own_prop_desc_) {
          jsi::Value errDesc = object_get_own_prop_desc_->callWithThis(
              rt_, *object_ctor_, val, jsi::String::createFromAscii(rt_, "errors"));
          has_own_errors = errDesc.isObject();
        }
        if (has_own_errors) {
          jsi::Value errorsVal = obj.getProperty(rt_, "errors");
          uint32_t errorsIdx = serialize(errorsVal, depth + 1);
          out_.nodes[idx].has_errors = true;
          out_.nodes[idx].errors_idx = errorsIdx;
        }
      }

      // Recursively clone .cause when present as an own property.
      if (object_ctor_ && object_get_own_prop_desc_) {
        jsi::Value causeDesc = object_get_own_prop_desc_->callWithThis(
            rt_, *object_ctor_, val, jsi::String::createFromAscii(rt_, "cause"));
        if (causeDesc.isObject()) {
          jsi::Value causeVal = obj.getProperty(rt_, "cause");
          uint32_t causeIdx = serialize(causeVal, depth + 1);
          out_.nodes[idx].has_cause = true;
          out_.nodes[idx].cause_idx = causeIdx;
        }
      }
      return idx;
    }

    // Uncloneable built-ins via intrinsic brand checks (prototypes and spoofed toStringTag clone).
    if (isUncloneableBuiltin(obj)) {
      throw makeDataCloneError(rt_, "Object could not be cloned.");
    }

    bool is_arr = obj.isArray(rt_);
    if (!is_arr && array_ctor_ && array_is_array_) {
      try {
        jsi::Value check = array_is_array_->callWithThis(rt_, *array_ctor_, val);
        is_arr = check.isBool() && check.getBool();
      } catch (const jsi::JSError &err) {
        if (isRevokedProxyError(err)) {
          throw makeDataCloneError(rt_, "Revoked Proxy could not be cloned.");
        }
        throw;
      }
    }
    if (is_arr) {
      size_t arrLen = 0;
      if (obj.isArray(rt_)) {
        arrLen = obj.getArray(rt_).size(rt_);
      } else {
        jsi::Value lenVal = obj.getProperty(rt_, "length");
        if (lenVal.isNumber() && std::isfinite(lenVal.getNumber()) && lenVal.getNumber() >= 0.0) {
          arrLen = static_cast<size_t>(lenVal.getNumber());
        }
      }
      uint32_t idx = allocNode(CloneKind::Array, obj);
      out_.nodes[idx].array_length = arrLen;
      // Use Object.keys to preserve holes on sparse arrays AND own enumerable expando properties.
      jsi::Array names = getOwnEnumerableKeys(val, obj);
      size_t keyCount = names.size(rt_);
      if (keyCount > kMaxCloneNodes || out_.nodes.size() + keyCount > kMaxCloneNodes) {
        throw makeDataCloneError(rt_, "Maximum structured clone array size exceeded.");
      }
      std::vector<std::pair<std::u16string, uint32_t>> props;
      props.reserve(keyCount);
      for (size_t i = 0; i < keyCount; ++i) {
        jsi::Value k = names.getValueAtIndex(rt_, i);
        if (!k.isString()) continue;
        jsi::String keyStr = k.getString(rt_);
        if (object_has_own_prop_) {
          jsi::Value has = object_has_own_prop_->callWithThis(rt_, obj, keyStr);
          if (!has.isBool() || !has.getBool()) continue;
        }
        std::u16string keyU16 = keyStr.utf16(rt_);
        jsi::Value v = obj.getProperty(rt_, keyStr);
        uint32_t childIdx = serialize(v, depth + 1);
        props.emplace_back(std::move(keyU16), childIdx);
      }
      out_.nodes[idx].props = std::move(props);
      return idx;
    }

    // Plain object: ONLY own enumerable string properties (Object.keys, NOT getPropertyNames
    // which includes prototype chain properties). Re-check hasOwnProperty before each read
    // in case an earlier getter deleted a subsequent property.
    jsi::Array names = getOwnEnumerableKeys(val, obj);
    uint32_t idx = allocNode(CloneKind::Object, obj);
    size_t len = names.size(rt_);
    std::vector<std::pair<std::u16string, uint32_t>> props;
    props.reserve(len);
    for (size_t i = 0; i < len; ++i) {
      jsi::Value k = names.getValueAtIndex(rt_, i);
      if (!k.isString()) continue;
      jsi::String keyStr = k.getString(rt_);
      if (object_has_own_prop_) {
        jsi::Value has = object_has_own_prop_->callWithThis(rt_, obj, keyStr);
        if (!has.isBool() || !has.getBool()) continue;
      }
      std::u16string keyU16 = keyStr.utf16(rt_);
      jsi::Value v = obj.getProperty(rt_, keyStr);
      uint32_t childIdx = serialize(v, depth + 1);
      props.emplace_back(std::move(keyU16), childIdx);
    }
    out_.nodes[idx].props = std::move(props);
    return idx;
  }

  void detachTransfers() {
    if (transferred_buffers_.empty()) return;
    // Re-check detached status after serialization (a getter may have detached a buffer mid-clone).
    for (const auto &ab : transferred_buffers_) {
      if (ab.detached(rt_)) {
        throw makeDataCloneError(rt_, "Cannot transfer a detached ArrayBuffer.");
      }
    }
    // Sync any mutations made to transferred buffers during serialization before detaching.
    for (const auto &ab : transferred_buffers_) {
      uint64_t uid = objectId(ab);
      std::optional<uint32_t> bufIdx;
      if (uid != 0) {
        auto it = buf_by_id_.find(uid);
        if (it != buf_by_id_.end()) bufIdx = it->second;
      } else {
        for (const auto &entry : buf_linear_) {
          if (jsi::Object::strictEquals(rt_, entry.first, ab)) {
            bufIdx = entry.second;
            break;
          }
        }
      }
      if (bufIdx && *bufIdx < out_.buffers.size()) {
        size_t sz = ab.size(rt_);
        const uint8_t *raw = sz > 0 ? ab.data(rt_) : nullptr;
        auto &dst = out_.buffers[*bufIdx];
        if (sz == dst->size() && sz > 0 && raw && dst->data()) {
          std::memcpy(dst->data(), raw, sz);
        }
      }
    }
    if (ab_proto_transfer_) {
      for (auto &ab : transferred_buffers_) {
        if (ab.detached(rt_)) continue;
        try {
          ab_proto_transfer_->callWithThis(rt_, ab, jsi::Value(0));
        } catch (...) {
          // Best-effort detach; backing buffer was already safely copied so no cross-thread aliasing exists.
        }
      }
      return;
    }
#ifdef JSI_UNSTABLE
    if (auto *iser = jsi::castInterface<jsi::ISerialization>(&rt_)) {
      jsi::Array transferArr(rt_, transferred_buffers_.size());
      for (size_t i = 0; i < transferred_buffers_.size(); ++i) {
        transferArr.setValueAtIndex(rt_, i, jsi::Value(rt_, transferred_buffers_[i]));
      }
      try {
        auto serialized = iser->serializeWithTransfer(jsi::Value::undefined(), transferArr);
        (void)serialized;
        return;
      } catch (...) {
        // Best-effort detach; backing buffer was already safely copied.
      }
    }
#endif
    jsi::Value hiVal = rt_.global().getProperty(rt_, "HermesInternal");
    if (hiVal.isObject()) {
      jsi::Value detachVal = hiVal.getObject(rt_).getProperty(rt_, "detachArrayBuffer");
      if (detachVal.isObject() && detachVal.getObject(rt_).isFunction(rt_)) {
        jsi::Function detachFn = detachVal.getObject(rt_).getFunction(rt_);
        for (auto &ab : transferred_buffers_) {
          if (ab.detached(rt_)) continue;
          try {
            detachFn.call(rt_, jsi::Value(rt_, ab));
          } catch (...) {
          }
        }
      }
    }
  }

private:
  bool isErrorInstance(const jsi::Value &val, const jsi::Object &obj) {
    if (error_ctor_ && error_is_error_) {
      jsi::Value r = error_is_error_->callWithThis(rt_, *error_ctor_, val);
      return r.isBool() && r.getBool();
    }
    if (object_to_string_) {
      jsi::Value s = object_to_string_->callWithThis(rt_, obj);
      return s.isString() && s.getString(rt_).utf8(rt_) == "[object Error]";
    }
    return error_ctor_ && obj.instanceOf(rt_, *error_ctor_);
  }

  bool isUncloneableBuiltin(const jsi::Object &obj) {
    if (weakmap_has_ && probe_obj_) {
      try {
        weakmap_has_->callWithThis(rt_, obj, jsi::Value(rt_, *probe_obj_));
        return true;
      } catch (const jsi::JSError &) {
      }
    }
    if (weakset_has_ && probe_obj_) {
      try {
        weakset_has_->callWithThis(rt_, obj, jsi::Value(rt_, *probe_obj_));
        return true;
      } catch (const jsi::JSError &) {
      }
    }
    if (promise_then_ && noop_fn_) {
      bool passed_then = false;
      try {
        promise_then_->callWithThis(rt_, obj, jsi::Value(rt_, *noop_fn_), jsi::Value(rt_, *noop_fn_));
        passed_then = true;
      } catch (const jsi::JSError &) {
      }
      if (passed_then) {
        if (promise_then_is_strict_brand_) {
          return true;
        }
        // Hermes's JS Promise polyfill checks `instanceof Promise` inside `.then`;
        // distinguish real Promise instances from `Object.create(Promise.prototype)` via
        // the own internal state slots initialized by the Promise constructor (`_x`, `_y`).
        if (object_has_own_prop_) {
          jsi::Value hasX = object_has_own_prop_->callWithThis(rt_, obj, jsi::String::createFromAscii(rt_, "_x"));
          jsi::Value hasY = object_has_own_prop_->callWithThis(rt_, obj, jsi::String::createFromAscii(rt_, "_y"));
          if (hasX.isBool() && hasX.getBool() && hasY.isBool() && hasY.getBool()) {
            return true;
          }
        }
      }
    }
    if (weakref_deref_) {
      try {
        weakref_deref_->callWithThis(rt_, obj);
        return true;
      } catch (const jsi::JSError &) {
      }
    }
    if (fr_unregister_ && probe_obj_) {
      try {
        fr_unregister_->callWithThis(rt_, obj, jsi::Value(rt_, *probe_obj_));
        return true;
      } catch (const jsi::JSError &) {
      }
    }
    return false;
  }

  jsi::Array getOwnEnumerableKeys(const jsi::Value &val, const jsi::Object &obj) {
    if (object_ctor_ && object_keys_) {
      try {
        return object_keys_->callWithThis(rt_, *object_ctor_, val).getObject(rt_).getArray(rt_);
      } catch (const jsi::JSError &err) {
        if (isRevokedProxyError(err)) {
          throw makeDataCloneError(rt_, "Revoked Proxy could not be cloned.");
        }
        throw;
      }
    }
    return obj.getPropertyNames(rt_);
  }

  uint64_t objectId(const jsi::Object &obj) const {
    return ihermes_ ? ihermes_->getUniqueID(obj) : 0;
  }

  std::optional<uint32_t> findSeen(const jsi::Object &obj) const {
    uint64_t uid = objectId(obj);
    if (uid != 0) {
      auto it = seen_by_id_.find(uid);
      if (it != seen_by_id_.end()) return it->second;
      return std::nullopt;
    }
    for (const auto &entry : seen_linear_) {
      if (jsi::Object::strictEquals(rt_, entry.first, obj)) {
        return entry.second;
      }
    }
    return std::nullopt;
  }

  uint32_t pushPrimitive(CloneKind kind) {
    uint32_t idx = static_cast<uint32_t>(out_.nodes.size());
    CloneNode node;
    node.kind = kind;
    out_.nodes.push_back(std::move(node));
    return idx;
  }

  uint32_t allocNode(CloneKind kind, const jsi::Object &obj) {
    uint32_t idx = pushPrimitive(kind);
    uint64_t uid = objectId(obj);
    if (uid != 0) {
      seen_by_id_[uid] = idx;
    } else {
      seen_linear_.emplace_back(jsi::Value(rt_, obj).getObject(rt_), idx);
    }
    return idx;
  }

  uint32_t captureBuffer(const jsi::ArrayBuffer &ab) {
    if (ab.detached(rt_)) {
      throw makeDataCloneError(rt_, "Cannot clone a detached ArrayBuffer.");
    }
    uint64_t uid = objectId(ab);
    if (uid != 0) {
      auto it = buf_by_id_.find(uid);
      if (it != buf_by_id_.end()) return it->second;
    } else {
      for (const auto &entry : buf_linear_) {
        if (jsi::Object::strictEquals(rt_, entry.first, ab)) {
          return entry.second;
        }
      }
    }

    // Always isolate bytes in a fresh VecMutableBuffer so sender & receiver threads can
    // never alias the same writable backing memory (even if Hermes lacks ArrayBuffer.transfer).
    size_t sz = ab.size(rt_);
    const uint8_t *raw = sz > 0 ? ab.data(rt_) : nullptr;
    std::vector<uint8_t> copy;
    if (sz > 0 && raw) {
      copy.assign(raw, raw + sz);
    }
    std::shared_ptr<jsi::MutableBuffer> mut = std::make_shared<VecMutableBuffer>(std::move(copy));

    uint32_t idx = static_cast<uint32_t>(out_.buffers.size());
    out_.buffers.push_back(std::move(mut));
    if (uid != 0) {
      buf_by_id_[uid] = idx;
    } else {
      buf_linear_.emplace_back(jsi::Value(rt_, ab).getObject(rt_), idx);
    }
    return idx;
  }

  jsi::Runtime &rt_;
  CloneGraph &out_;
  facebook::hermes::IHermes *ihermes_;
  std::optional<jsi::Function> object_ctor_;
  std::optional<jsi::Function> object_keys_;
  std::optional<jsi::Function> object_get_own_prop_desc_;
  std::optional<jsi::Function> object_has_own_prop_;
  std::optional<jsi::Function> object_to_string_;
  std::optional<jsi::Function> object_get_prototype_of_;
  std::optional<jsi::Function> array_ctor_;
  std::optional<jsi::Function> array_is_array_;
  std::optional<jsi::Function> typed_array_tag_getter_;
  std::optional<jsi::Function> typed_array_buffer_getter_;
  std::optional<jsi::Function> typed_array_byte_offset_getter_;
  std::optional<jsi::Function> typed_array_byte_length_getter_;
  std::optional<jsi::Function> date_ctor_;
  std::optional<jsi::Function> date_proto_get_time_;
  std::optional<jsi::Function> regexp_ctor_;
  std::optional<jsi::Object> regexp_proto_;
  std::optional<jsi::Function> regexp_source_getter_;
  std::optional<jsi::Function> regexp_flags_getter_;
  std::vector<std::pair<char16_t, jsi::Function>> regexp_flag_getters_;
  std::optional<jsi::Function> map_ctor_;
  std::optional<jsi::Function> map_size_getter_;
  std::optional<jsi::Function> map_proto_for_each_;
  std::optional<jsi::Function> set_ctor_;
  std::optional<jsi::Function> set_size_getter_;
  std::optional<jsi::Function> set_proto_for_each_;
  std::optional<jsi::Function> error_ctor_;
  std::optional<jsi::Function> error_is_error_;
  std::optional<jsi::Function> aggregate_error_ctor_;
  std::optional<jsi::Function> dom_exception_ctor_;
  std::optional<jsi::Function> dom_ex_name_getter_;
  std::optional<jsi::Function> dom_ex_message_getter_;
  std::optional<jsi::Function> dataview_ctor_;
  std::optional<jsi::Function> dataview_buffer_getter_;
  std::optional<jsi::Function> dataview_byte_offset_getter_;
  std::optional<jsi::Function> dataview_byte_length_getter_;
  std::optional<jsi::Function> boolean_ctor_;
  std::optional<jsi::Function> boolean_value_of_;
  std::optional<jsi::Function> number_ctor_;
  std::optional<jsi::Function> number_value_of_;
  std::optional<jsi::Function> string_ctor_;
  std::optional<jsi::Function> string_value_of_;
  std::optional<jsi::Function> bigint_ctor_;
  std::optional<jsi::Function> bigint_value_of_;
  std::optional<jsi::Function> symbol_ctor_;
  std::optional<jsi::Function> symbol_value_of_;
  std::optional<jsi::Function> weakmap_ctor_;
  std::optional<jsi::Function> weakmap_has_;
  std::optional<jsi::Function> weakset_ctor_;
  std::optional<jsi::Function> weakset_has_;
  std::optional<jsi::Function> promise_ctor_;
  std::optional<jsi::Function> promise_then_;
  bool promise_then_is_strict_brand_ = true;
  std::optional<jsi::Function> weakref_ctor_;
  std::optional<jsi::Function> weakref_deref_;
  std::optional<jsi::Function> finalization_registry_ctor_;
  std::optional<jsi::Function> fr_unregister_;
  std::optional<jsi::Object> probe_obj_;
  std::optional<jsi::Function> noop_fn_;
  std::optional<jsi::Function> ab_ctor_;
  std::optional<jsi::Function> ab_is_view_;
  std::optional<jsi::Function> ab_proto_transfer_;

  std::unordered_map<uint64_t, uint32_t> seen_by_id_;
  std::vector<std::pair<jsi::Object, uint32_t>> seen_linear_;
  std::unordered_map<uint64_t, uint32_t> buf_by_id_;
  std::vector<std::pair<jsi::Object, uint32_t>> buf_linear_;
  std::vector<jsi::ArrayBuffer> transferred_buffers_;
};

class Deserializer {
public:
  Deserializer(jsi::Runtime &rt, const CloneGraph &graph)
      : rt_(rt), graph_(graph), materialized_(graph.nodes.size()), has_materialized_(graph.nodes.size(), 0) {
    jsi::Value objCtorVal = rt_.global().getProperty(rt_, "Object");
    if (objCtorVal.isObject() && objCtorVal.getObject(rt_).isFunction(rt_)) {
      object_ctor_ = objCtorVal.getObject(rt_).getFunction(rt_);
      jsi::Value defProp = object_ctor_->getProperty(rt_, "defineProperty");
      if (defProp.isObject() && defProp.getObject(rt_).isFunction(rt_)) {
        define_property_ = defProp.getObject(rt_).getFunction(rt_);
      }
      jsi::Value createProp = object_ctor_->getProperty(rt_, "create");
      if (createProp.isObject() && createProp.getObject(rt_).isFunction(rt_)) {
        object_create_ = createProp.getObject(rt_).getFunction(rt_);
      }
    }
    buffers_.reserve(graph.buffers.size());
    for (const auto &buf : graph.buffers) {
      buffers_.push_back(rt_.createArrayBuffer(buf));
    }
  }

  jsi::Value materialize(uint32_t idx, int depth = 0) {
    if (depth > kMaxCloneDepth + 4) {
      throw makeDataCloneError(rt_, "Maximum structured clone deserialize depth exceeded.");
    }
    if (idx >= graph_.nodes.size()) return jsi::Value::undefined();
    if (has_materialized_[idx]) {
      return jsi::Value(rt_, materialized_[idx]);
    }

    const CloneNode &n = graph_.nodes[idx];
    switch (n.kind) {
      case CloneKind::Undefined:
        return jsi::Value::undefined();
      case CloneKind::Null:
        return jsi::Value::null();
      case CloneKind::Bool:
        return jsi::Value(n.boolean);
      case CloneKind::Number:
        return jsi::Value(n.number);
      case CloneKind::String:
        return jsi::String::createFromUtf16(rt_, n.str);
      case CloneKind::BigInt: {
        jsi::Function biCtor = rt_.global().getPropertyAsFunction(rt_, "BigInt");
        return biCtor.call(rt_, jsi::String::createFromUtf8(rt_, n.bigint_str));
      }
      case CloneKind::Date: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "Date");
        jsi::Value v = ctor.callAsConstructor(rt_, jsi::Value(n.number));
        store(idx, v);
        return v;
      }
      case CloneKind::RegExp: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "RegExp");
        jsi::Value v = ctor.callAsConstructor(
            rt_,
            jsi::String::createFromUtf16(rt_, n.str),
            jsi::String::createFromUtf16(rt_, n.str2));
        store(idx, v);
        return v;
      }
      case CloneKind::DOMException: {
        jsi::Value domExVal = rt_.global().getProperty(rt_, "DOMException");
        jsi::Value v;
        if (domExVal.isObject() && domExVal.getObject(rt_).isFunction(rt_)) {
          v = domExVal.getObject(rt_).getFunction(rt_).callAsConstructor(
              rt_,
              jsi::String::createFromUtf16(rt_, n.str),
              jsi::String::createFromUtf16(rt_, n.str2));
        } else {
          jsi::Function errCtor = rt_.global().getPropertyAsFunction(rt_, "Error");
          v = errCtor.callAsConstructor(rt_, jsi::String::createFromUtf16(rt_, n.str));
          if (v.isObject()) {
            v.getObject(rt_).setProperty(rt_, "name", jsi::String::createFromUtf16(rt_, n.str2));
          }
        }
        store(idx, v);
        if (v.isObject()) {
          jsi::Object o = v.getObject(rt_);
          if (!n.str3.empty()) {
            defineNonEnumProp(v, o, "stack", jsi::String::createFromUtf16(rt_, n.str3));
          }
          if (n.has_cause) {
            jsi::Value causeVal = materialize(n.cause_idx, depth + 1);
            defineNonEnumProp(v, o, "cause", std::move(causeVal));
          }
        }
        return v;
      }
      case CloneKind::BoxedBool: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "Boolean");
        jsi::Value v = ctor.callAsConstructor(rt_, jsi::Value(n.boolean));
        store(idx, v);
        return v;
      }
      case CloneKind::BoxedNumber: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "Number");
        jsi::Value v = ctor.callAsConstructor(rt_, jsi::Value(n.number));
        store(idx, v);
        return v;
      }
      case CloneKind::BoxedString: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "String");
        jsi::Value v = ctor.callAsConstructor(rt_, jsi::String::createFromUtf16(rt_, n.str));
        store(idx, v);
        return v;
      }
      case CloneKind::BoxedBigInt: {
        jsi::Function biCtor = rt_.global().getPropertyAsFunction(rt_, "BigInt");
        jsi::Value prim = biCtor.call(rt_, jsi::String::createFromUtf8(rt_, n.bigint_str));
        jsi::Function objCtor = rt_.global().getPropertyAsFunction(rt_, "Object");
        jsi::Value v = objCtor.call(rt_, std::move(prim));
        store(idx, v);
        return v;
      }
      case CloneKind::Error: {
        // Strictly allowlist standard ECMAScript Error constructors (never invoke arbitrary globals).
        const char *safeCtor = n.has_errors ? "AggregateError" : allowedErrorCtorName(n.str2);
        jsi::Value ctorVal = rt_.global().getProperty(rt_, safeCtor);
        if (!ctorVal.isObject() || !ctorVal.getObject(rt_).isFunction(rt_)) {
          safeCtor = "Error";
          ctorVal = rt_.global().getProperty(rt_, "Error");
        }
        jsi::Function ctor = ctorVal.getObject(rt_).getFunction(rt_);
        jsi::Value v;
        if (std::strcmp(safeCtor, "AggregateError") == 0) {
          if (n.has_message) {
            v = ctor.callAsConstructor(
                rt_, jsi::Array(rt_, 0), jsi::String::createFromUtf16(rt_, n.str));
          } else {
            v = ctor.callAsConstructor(rt_, jsi::Array(rt_, 0));
          }
        } else {
          if (n.has_message) {
            v = ctor.callAsConstructor(rt_, jsi::String::createFromUtf16(rt_, n.str));
          } else {
            v = ctor.callAsConstructor(rt_);
          }
        }
        store(idx, v);
        if (v.isObject()) {
          jsi::Object o = v.getObject(rt_);
          if (!n.str3.empty()) {
            defineNonEnumProp(v, o, "stack", jsi::String::createFromUtf16(rt_, n.str3));
          }
          if (n.has_errors) {
            jsi::Value errorsVal = materialize(n.errors_idx, depth + 1);
            defineNonEnumProp(v, o, "errors", std::move(errorsVal));
          }
          if (n.has_cause) {
            jsi::Value causeVal = materialize(n.cause_idx, depth + 1);
            defineNonEnumProp(v, o, "cause", std::move(causeVal));
          }
        }
        return v;
      }
      case CloneKind::ArrayBuffer: {
        jsi::Value v = (n.buffer_idx < buffers_.size())
            ? jsi::Value(rt_, buffers_[n.buffer_idx])
            : jsi::Value::undefined();
        store(idx, v);
        return v;
      }
      case CloneKind::TypedArray: {
        if (n.buffer_idx >= buffers_.size()) return jsi::Value::undefined();
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, typedArrayCtorName(n.typed_kind));
        size_t elem_size = typedArrayElementSize(n.typed_kind);
        size_t count = elem_size > 0 ? (n.byte_length / elem_size) : 0;
        jsi::Value v = ctor.callAsConstructor(
            rt_,
            jsi::Value(rt_, buffers_[n.buffer_idx]),
            jsi::Value(static_cast<double>(n.byte_offset)),
            jsi::Value(static_cast<double>(count)));
        store(idx, v);
        return v;
      }
      case CloneKind::Array: {
        jsi::Array arr(rt_, 0);
        if (n.array_length > 0) {
          arr.setProperty(rt_, "length", jsi::Value(static_cast<double>(n.array_length)));
        }
        jsi::Value arrVal(rt_, arr);
        store(idx, arrVal);
        for (const auto &kv : n.props) {
          jsi::Value propVal = materialize(kv.second, depth + 1);
          defineEnumDataProp(arrVal, arr, jsi::String::createFromUtf16(rt_, kv.first), std::move(propVal));
        }
        return arrVal;
      }
      case CloneKind::Object: {
        jsi::Object obj(rt_);
        jsi::Value objVal(rt_, obj);
        store(idx, objVal);
        for (const auto &kv : n.props) {
          jsi::Value propVal = materialize(kv.second, depth + 1);
          defineEnumDataProp(objVal, obj, jsi::String::createFromUtf16(rt_, kv.first), std::move(propVal));
        }
        return objVal;
      }
      case CloneKind::Map: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "Map");
        jsi::Value mapVal = ctor.callAsConstructor(rt_);
        store(idx, mapVal);
        jsi::Object mapObj = mapVal.getObject(rt_);
        jsi::Function setFn = mapObj.getPropertyAsFunction(rt_, "set");
        for (const auto &kv : n.entries) {
          setFn.callWithThis(rt_, mapObj, materialize(kv.first, depth + 1), materialize(kv.second, depth + 1));
        }
        return mapVal;
      }
      case CloneKind::Set: {
        jsi::Function ctor = rt_.global().getPropertyAsFunction(rt_, "Set");
        jsi::Value setVal = ctor.callAsConstructor(rt_);
        store(idx, setVal);
        jsi::Object setObj = setVal.getObject(rt_);
        jsi::Function addFn = setObj.getPropertyAsFunction(rt_, "add");
        for (uint32_t itemIdx : n.children) {
          addFn.callWithThis(rt_, setObj, materialize(itemIdx, depth + 1));
        }
        return setVal;
      }
    }
    return jsi::Value::undefined();
  }

private:
  void store(uint32_t idx, const jsi::Value &val) {
    materialized_[idx] = jsi::Value(rt_, val);
    has_materialized_[idx] = 1;
  }

  jsi::Object makeNullProtoObject() {
    if (object_ctor_ && object_create_) {
      jsi::Value v = object_create_->callWithThis(rt_, *object_ctor_, jsi::Value::null());
      if (v.isObject()) return v.getObject(rt_);
    }
    return jsi::Object(rt_);
  }

  void defineEnumDataProp(
      const jsi::Value &targetVal,
      jsi::Object &targetObj,
      const jsi::String &key,
      jsi::Value propVal) {
    if (object_ctor_ && define_property_) {
      jsi::Object desc = makeNullProtoObject();
      desc.setProperty(rt_, "value", std::move(propVal));
      desc.setProperty(rt_, "writable", true);
      desc.setProperty(rt_, "enumerable", true);
      desc.setProperty(rt_, "configurable", true);
      define_property_->callWithThis(rt_, *object_ctor_, targetVal, key, std::move(desc));
    } else {
      targetObj.setProperty(rt_, key, std::move(propVal));
    }
  }

  void defineNonEnumProp(const jsi::Value &targetVal, jsi::Object &targetObj, const char *name, jsi::Value propVal) {
    if (object_ctor_ && define_property_) {
      jsi::Object desc = makeNullProtoObject();
      desc.setProperty(rt_, "value", std::move(propVal));
      desc.setProperty(rt_, "writable", true);
      desc.setProperty(rt_, "enumerable", false);
      desc.setProperty(rt_, "configurable", true);
      define_property_->callWithThis(
          rt_, *object_ctor_, targetVal, jsi::String::createFromAscii(rt_, name), std::move(desc));
    } else {
      targetObj.setProperty(rt_, name, std::move(propVal));
    }
  }

  jsi::Runtime &rt_;
  const CloneGraph &graph_;
  std::optional<jsi::Function> object_ctor_;
  std::optional<jsi::Function> define_property_;
  std::optional<jsi::Function> object_create_;
  std::vector<jsi::ArrayBuffer> buffers_;
  std::vector<jsi::Value> materialized_;
  std::vector<uint8_t> has_materialized_;
};

} // namespace

CloneGraph structuredCloneSerialize(
    jsi::Runtime &rt,
    const jsi::Value &value,
    const jsi::Value *transfer_list,
    bool allow_array_transfer) {
  CloneGraph graph;
  Serializer ser(rt, graph);
  ser.collectTransfers(transfer_list, allow_array_transfer);
  ser.serialize(value, 0);
  ser.detachTransfers();
  return graph;
}

jsi::Value structuredCloneDeserialize(
    jsi::Runtime &rt,
    const CloneGraph &graph) {
  if (graph.empty()) return jsi::Value::undefined();
  Deserializer deser(rt, graph);
  return deser.materialize(0);
}

} // namespace bake
