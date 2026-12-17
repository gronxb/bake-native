#include "bake_clone_internal.h"

#include <cmath>
#include <cstring>
#include <utility>

namespace bake::clone_internal {

namespace jsi = facebook::jsi;

std::optional<uint32_t> CloneSerializer::trySerializePrimitive(const jsi::Value &val) {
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
  return std::nullopt;
}

std::optional<uint32_t> CloneSerializer::trySerializeArrayBufferView(
    const jsi::Value &val,
    const jsi::Object &obj) {
  if (!ab_ctor_ || !ab_is_view_) return std::nullopt;
  jsi::Value check = ab_is_view_->callWithThis(rt_, *ab_ctor_, val);
  if (!check.isBool() || !check.getBool()) return std::nullopt;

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

std::optional<uint32_t> CloneSerializer::trySerializeBoxedPrimitive(const jsi::Object &obj) {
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
  return std::nullopt;
}

std::optional<uint32_t> CloneSerializer::trySerializeDateOrRegExp(const jsi::Object &obj) {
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
  return std::nullopt;
}

std::optional<uint32_t> CloneSerializer::trySerializeMapOrSet(const jsi::Object &obj, int depth) {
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
      auto active = std::make_shared<bool>(true);
      struct ActiveGuard {
        std::shared_ptr<bool> flag;
        ~ActiveGuard() { *flag = false; }
      } guard{active};
      jsi::Function cb = jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "_cloneMap"),
          2,
          [this, &entries, depth, active](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
            if (*active && count >= 2) {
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
      auto active = std::make_shared<bool>(true);
      struct ActiveGuard {
        std::shared_ptr<bool> flag;
        ~ActiveGuard() { *flag = false; }
      } guard{active};
      jsi::Function cb = jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "_cloneSet"),
          1,
          [this, &items, depth, active](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
            if (*active && count >= 1) {
              items.push_back(serialize(args[0], depth + 1));
            }
            return jsi::Value::undefined();
          });
      set_proto_for_each_->callWithThis(rt_, obj, cb);
      out_.nodes[idx].children = std::move(items);
      return idx;
    }
  }
  return std::nullopt;
}

std::optional<uint32_t> CloneSerializer::trySerializeErrorOrDOMException(
    const jsi::Value &val,
    const jsi::Object &obj,
    int depth) {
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
    const char *standardCtor = clone_codec::allowedErrorCtorName(nameStr);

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
    out_.nodes[idx].str2 = clone_codec::asciiToU16(standardCtor);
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
  return std::nullopt;
}

std::vector<std::pair<std::u16string, uint32_t>> CloneSerializer::serializeOwnProperties(
    const jsi::Object &obj,
    const jsi::Array &names,
    int depth) {
  size_t count = names.size(rt_);
  std::vector<std::pair<std::u16string, uint32_t>> props;
  props.reserve(count);
  for (size_t i = 0; i < count; ++i) {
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
  return props;
}

uint32_t CloneSerializer::serializeArray(
    const jsi::Value &val,
    const jsi::Object &obj,
    int depth) {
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
  if (keyCount > budget_.max_nodes || out_.nodes.size() + keyCount > budget_.max_nodes) {
    throw makeDataCloneError(rt_, "Maximum structured clone array size exceeded.");
  }
  out_.nodes[idx].props = serializeOwnProperties(obj, names, depth);
  return idx;
}

uint32_t CloneSerializer::serializePlainObject(
    const jsi::Value &val,
    const jsi::Object &obj,
    int depth) {
  // Plain object: ONLY own enumerable string properties (Object.keys, NOT getPropertyNames
  // which includes prototype chain properties). Re-check hasOwnProperty before each read
  // in case an earlier getter deleted a subsequent property.
  jsi::Array names = getOwnEnumerableKeys(val, obj);
  uint32_t idx = allocNode(CloneKind::Object, obj);
  out_.nodes[idx].props = serializeOwnProperties(obj, names, depth);
  return idx;
}

uint32_t CloneSerializer::serialize(const jsi::Value &val, int depth) {
  if (budget_.checkDepth(depth) != clone_codec::CloneLimitStatus::Ok) {
    throw makeDataCloneError(rt_, "Maximum structured clone depth exceeded.");
  }
  if (budget_.checkNodeAllocation(out_.nodes.size()) != clone_codec::CloneLimitStatus::Ok) {
    throw makeDataCloneError(rt_, "Maximum structured clone size exceeded.");
  }
  if (auto prim = trySerializePrimitive(val); prim.has_value()) {
    return *prim;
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

  if (auto view = trySerializeArrayBufferView(val, obj); view.has_value()) {
    return *view;
  }
  if (auto boxed = trySerializeBoxedPrimitive(obj); boxed.has_value()) {
    return *boxed;
  }
  if (auto dr = trySerializeDateOrRegExp(obj); dr.has_value()) {
    return *dr;
  }
  if (auto ms = trySerializeMapOrSet(obj, depth); ms.has_value()) {
    return *ms;
  }
  if (auto err = trySerializeErrorOrDOMException(val, obj, depth); err.has_value()) {
    return *err;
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
    return serializeArray(val, obj, depth);
  }
  return serializePlainObject(val, obj, depth);
}

} // namespace bake::clone_internal
