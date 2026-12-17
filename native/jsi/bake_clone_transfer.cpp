#include "bake_clone_internal.h"

#include <cstring>
#include <utility>

#include <hermes/hermes.h>

namespace bake::clone_internal {

namespace jsi = facebook::jsi;

CloneSerializer::CloneSerializer(jsi::Runtime &rt, CloneGraph &out)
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

void CloneSerializer::collectTransfers(const jsi::Value *transfer_list, bool allow_array_transfer) {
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
    if (len > budget_.max_nodes) {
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
      if (budget_.checkNodeAllocation(items.size()) != clone_codec::CloneLimitStatus::Ok) {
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
      if (!transfer_state_.registerTransfer(uid)) {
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

void CloneSerializer::detachTransfers() {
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
      bufIdx = transfer_state_.findCapturedBuffer(uid);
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

bool CloneSerializer::isErrorInstance(const jsi::Value &val, const jsi::Object &obj) {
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

bool CloneSerializer::isUncloneableBuiltin(const jsi::Object &obj) {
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

jsi::Array CloneSerializer::getOwnEnumerableKeys(const jsi::Value &val, const jsi::Object &obj) {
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

uint64_t CloneSerializer::objectId(const jsi::Object &obj) const {
  return ihermes_ ? ihermes_->getUniqueID(obj) : 0;
}

std::optional<uint32_t> CloneSerializer::findSeen(const jsi::Object &obj) const {
  uint64_t uid = objectId(obj);
  if (uid != 0) {
    return seen_by_id_.find(uid);
  }
  for (const auto &entry : seen_linear_) {
    if (jsi::Object::strictEquals(rt_, entry.first, obj)) {
      return entry.second;
    }
  }
  return std::nullopt;
}

uint32_t CloneSerializer::pushPrimitive(CloneKind kind) {
  uint32_t idx = static_cast<uint32_t>(out_.nodes.size());
  CloneNode node;
  node.kind = kind;
  out_.nodes.push_back(std::move(node));
  return idx;
}

uint32_t CloneSerializer::allocNode(CloneKind kind, const jsi::Object &obj) {
  uint32_t idx = pushPrimitive(kind);
  uint64_t uid = objectId(obj);
  if (uid != 0) {
    seen_by_id_.record(uid, idx);
  } else {
    seen_linear_.emplace_back(jsi::Value(rt_, obj).getObject(rt_), idx);
  }
  return idx;
}

uint32_t CloneSerializer::captureBuffer(const jsi::ArrayBuffer &ab) {
  if (ab.detached(rt_)) {
    throw makeDataCloneError(rt_, "Cannot clone a detached ArrayBuffer.");
  }
  uint64_t uid = objectId(ab);
  if (uid != 0) {
    if (auto existing = transfer_state_.findCapturedBuffer(uid); existing.has_value()) {
      return *existing;
    }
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
    transfer_state_.recordCapturedBuffer(uid, idx);
  } else {
    buf_linear_.emplace_back(jsi::Value(rt_, ab).getObject(rt_), idx);
  }
  return idx;
}

} // namespace bake::clone_internal
