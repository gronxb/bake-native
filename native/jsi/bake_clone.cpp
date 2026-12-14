#include "bake_clone.h"

#include <cstring>
#include <unordered_map>
#include <unordered_set>

#include <hermes/hermes.h>

namespace bake {

namespace jsi = facebook::jsi;

namespace {

constexpr int kMaxCloneDepth = 512;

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
    date_ctor_ = loadCtor("Date");
    regexp_ctor_ = loadCtor("RegExp");
    map_ctor_ = loadCtor("Map");
    set_ctor_ = loadCtor("Set");
    error_ctor_ = loadCtor("Error");
    ab_ctor_ = loadCtor("ArrayBuffer");
    if (ab_ctor_) {
      jsi::Value isViewVal = ab_ctor_->getProperty(rt_, "isView");
      if (isViewVal.isObject() && isViewVal.getObject(rt_).isFunction(rt_)) {
        ab_is_view_ = isViewVal.getObject(rt_).getFunction(rt_);
      }
    }
  }

  void collectTransfers(const jsi::Value *transfer_list) {
    if (!transfer_list || transfer_list->isUndefined() || transfer_list->isNull()) return;
    if (!transfer_list->isObject()) {
      throw makeDataCloneError(rt_, "Transfer list must be an array of transferable objects.");
    }
    jsi::Object obj = transfer_list->getObject(rt_);
    jsi::Array arr = obj.isArray(rt_)
        ? obj.getArray(rt_)
        : [&]() -> jsi::Array {
            // Support { transfer: [...] } StructuredSerializeOptions
            jsi::Value inner = obj.getProperty(rt_, "transfer");
            if (inner.isUndefined() || inner.isNull()) return jsi::Array(rt_, 0);
            if (!inner.isObject() || !inner.getObject(rt_).isArray(rt_)) {
              throw makeDataCloneError(rt_, "options.transfer must be an array.");
            }
            return inner.getObject(rt_).getArray(rt_);
          }();

    size_t len = arr.size(rt_);
    std::unordered_set<uint64_t> seen_ids;
    for (size_t i = 0; i < len; ++i) {
      jsi::Value item = arr.getValueAtIndex(rt_, i);
      if (!item.isObject() || !item.getObject(rt_).isArrayBuffer(rt_)) {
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
        transfer_ids_.insert(uid);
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
      out_.nodes[idx].str = val.getString(rt_).utf8(rt_);
      return idx;
    }
    if (val.isBigInt()) {
      uint32_t idx = pushPrimitive(CloneKind::BigInt);
      out_.nodes[idx].str = val.getBigInt(rt_).toString(rt_, 10).utf8(rt_);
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
        std::string tag = getToStringTag(rt_, obj);
        TypedArrayKind tk = TypedArrayKind::Uint8;
        if (tag.empty()) {
          // DataView may not have toStringTag if proto modified; check constructor name.
          jsi::Value ctor = obj.getProperty(rt_, "constructor");
          if (ctor.isObject()) {
            jsi::Value name = ctor.getObject(rt_).getProperty(rt_, "name");
            if (name.isString()) tag = name.getString(rt_).utf8(rt_);
          }
        }
        if (!typedArrayKindFromTag(tag, &tk)) {
          throw makeDataCloneError(rt_, "Unsupported ArrayBufferView type: " + tag);
        }
        jsi::Value bufVal = obj.getProperty(rt_, "buffer");
        if (!bufVal.isObject() || !bufVal.getObject(rt_).isArrayBuffer(rt_)) {
          throw makeDataCloneError(rt_, "ArrayBufferView has invalid buffer.");
        }
        jsi::ArrayBuffer ab = bufVal.getObject(rt_).getArrayBuffer(rt_);
        uint32_t buf_idx = captureBuffer(ab);
        size_t byte_offset = static_cast<size_t>(obj.getProperty(rt_, "byteOffset").getNumber());
        size_t byte_length = static_cast<size_t>(obj.getProperty(rt_, "byteLength").getNumber());
        uint32_t idx = allocNode(CloneKind::TypedArray, obj);
        out_.nodes[idx].typed_kind = tk;
        out_.nodes[idx].buffer_idx = buf_idx;
        out_.nodes[idx].byte_offset = byte_offset;
        out_.nodes[idx].byte_length = byte_length;
        return idx;
      }
    }

    if (date_ctor_ && obj.instanceOf(rt_, *date_ctor_)) {
      jsi::Value ms = obj.getPropertyAsFunction(rt_, "getTime").callWithThis(rt_, obj);
      uint32_t idx = allocNode(CloneKind::Date, obj);
      out_.nodes[idx].number = ms.isNumber() ? ms.getNumber() : 0.0;
      return idx;
    }

    if (regexp_ctor_ && obj.instanceOf(rt_, *regexp_ctor_)) {
      uint32_t idx = allocNode(CloneKind::RegExp, obj);
      jsi::Value src = obj.getProperty(rt_, "source");
      jsi::Value flags = obj.getProperty(rt_, "flags");
      out_.nodes[idx].str = src.isString() ? src.getString(rt_).utf8(rt_) : "";
      out_.nodes[idx].str2 = flags.isString() ? flags.getString(rt_).utf8(rt_) : "";
      return idx;
    }

    if (error_ctor_ && obj.instanceOf(rt_, *error_ctor_)) {
      uint32_t idx = allocNode(CloneKind::Error, obj);
      jsi::Value name = obj.getProperty(rt_, "name");
      jsi::Value msg = obj.getProperty(rt_, "message");
      jsi::Value stack = obj.getProperty(rt_, "stack");
      out_.nodes[idx].str2 = name.isString() ? name.getString(rt_).utf8(rt_) : "Error";
      out_.nodes[idx].str = msg.isString() ? msg.getString(rt_).utf8(rt_) : "";
      out_.nodes[idx].str3 = stack.isString() ? stack.getString(rt_).utf8(rt_) : "";
      return idx;
    }

    if (map_ctor_ && obj.instanceOf(rt_, *map_ctor_)) {
      uint32_t idx = allocNode(CloneKind::Map, obj);
      std::vector<std::pair<uint32_t, uint32_t>> entries;
      jsi::Function forEach = obj.getPropertyAsFunction(rt_, "forEach");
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
      forEach.callWithThis(rt_, obj, cb);
      out_.nodes[idx].entries = std::move(entries);
      return idx;
    }

    if (set_ctor_ && obj.instanceOf(rt_, *set_ctor_)) {
      uint32_t idx = allocNode(CloneKind::Set, obj);
      std::vector<uint32_t> items;
      jsi::Function forEach = obj.getPropertyAsFunction(rt_, "forEach");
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
      forEach.callWithThis(rt_, obj, cb);
      out_.nodes[idx].children = std::move(items);
      return idx;
    }

    if (obj.isArray(rt_)) {
      jsi::Array arr = obj.getArray(rt_);
      size_t len = arr.size(rt_);
      uint32_t idx = allocNode(CloneKind::Array, obj);
      std::vector<uint32_t> items;
      items.reserve(len);
      for (size_t i = 0; i < len; ++i) {
        items.push_back(serialize(arr.getValueAtIndex(rt_, i), depth + 1));
      }
      out_.nodes[idx].children = std::move(items);
      return idx;
    }

    // Plain object: own enumerable string properties
    uint32_t idx = allocNode(CloneKind::Object, obj);
    jsi::Array names = obj.getPropertyNames(rt_);
    size_t len = names.size(rt_);
    std::vector<std::pair<std::string, uint32_t>> props;
    props.reserve(len);
    for (size_t i = 0; i < len; ++i) {
      jsi::Value k = names.getValueAtIndex(rt_, i);
      if (!k.isString()) continue;
      jsi::String keyStr = k.getString(rt_);
      std::string keyUtf8 = keyStr.utf8(rt_);
      jsi::Value v = obj.getProperty(rt_, keyStr);
      uint32_t childIdx = serialize(v, depth + 1);
      props.emplace_back(std::move(keyUtf8), childIdx);
    }
    out_.nodes[idx].props = std::move(props);
    return idx;
  }

  void detachTransfers() {
    if (transferred_buffers_.empty()) return;
    for (auto &ab : transferred_buffers_) {
      if (ab.detached(rt_)) continue;
      // ES2024 ArrayBuffer.prototype.transfer detaches the original buffer when available.
      jsi::Value transferFn = ab.getProperty(rt_, "transfer");
      if (transferFn.isObject() && transferFn.getObject(rt_).isFunction(rt_)) {
        try {
          transferFn.getObject(rt_).getFunction(rt_).callWithThis(rt_, ab, jsi::Value(0));
        } catch (...) {
          // Best-effort detach when runtime lacks transfer().
        }
      }
    }
  }

private:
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

  bool isTransferred(const jsi::ArrayBuffer &ab) const {
    uint64_t uid = objectId(ab);
    if (uid != 0) return transfer_ids_.count(uid) > 0;
    for (const auto &t : transferred_buffers_) {
      if (jsi::Object::strictEquals(rt_, t, ab)) return true;
    }
    return false;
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

    std::shared_ptr<jsi::MutableBuffer> mut;
    if (isTransferred(ab)) {
      mut = ab.tryGetMutableBuffer(rt_);
    }
    if (!mut) {
      size_t sz = ab.size(rt_);
      const uint8_t *raw = sz > 0 ? ab.data(rt_) : nullptr;
      std::vector<uint8_t> copy;
      if (sz > 0 && raw) {
        copy.assign(raw, raw + sz);
      }
      mut = std::make_shared<VecMutableBuffer>(std::move(copy));
    }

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
  std::optional<jsi::Function> date_ctor_;
  std::optional<jsi::Function> regexp_ctor_;
  std::optional<jsi::Function> map_ctor_;
  std::optional<jsi::Function> set_ctor_;
  std::optional<jsi::Function> error_ctor_;
  std::optional<jsi::Function> ab_ctor_;
  std::optional<jsi::Function> ab_is_view_;

  std::unordered_map<uint64_t, uint32_t> seen_by_id_;
  std::vector<std::pair<jsi::Object, uint32_t>> seen_linear_;
  std::unordered_map<uint64_t, uint32_t> buf_by_id_;
  std::vector<std::pair<jsi::Object, uint32_t>> buf_linear_;
  std::unordered_set<uint64_t> transfer_ids_;
  std::vector<jsi::ArrayBuffer> transferred_buffers_;
};

class Deserializer {
public:
  Deserializer(jsi::Runtime &rt, const CloneGraph &graph)
      : rt_(rt), graph_(graph), materialized_(graph.nodes.size()), has_materialized_(graph.nodes.size(), 0) {
    buffers_.reserve(graph.buffers.size());
    for (const auto &buf : graph.buffers) {
      buffers_.push_back(rt_.createArrayBuffer(buf));
    }
  }

  jsi::Value materialize(uint32_t idx) {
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
        return jsi::String::createFromUtf8(rt_, n.str);
      case CloneKind::BigInt: {
        jsi::Function biCtor = rt_.global().getPropertyAsFunction(rt_, "BigInt");
        return biCtor.call(rt_, jsi::String::createFromUtf8(rt_, n.str));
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
            jsi::String::createFromUtf8(rt_, n.str),
            jsi::String::createFromUtf8(rt_, n.str2));
        store(idx, v);
        return v;
      }
      case CloneKind::Error: {
        jsi::Value ctorVal = rt_.global().getProperty(rt_, n.str2.c_str());
        jsi::Function ctor = (ctorVal.isObject() && ctorVal.getObject(rt_).isFunction(rt_))
            ? ctorVal.getObject(rt_).getFunction(rt_)
            : rt_.global().getPropertyAsFunction(rt_, "Error");
        jsi::Value v = ctor.callAsConstructor(rt_, jsi::String::createFromUtf8(rt_, n.str));
        if (v.isObject()) {
          jsi::Object o = v.getObject(rt_);
          o.setProperty(rt_, "name", jsi::String::createFromUtf8(rt_, n.str2));
          if (!n.str3.empty()) {
            o.setProperty(rt_, "stack", jsi::String::createFromUtf8(rt_, n.str3));
          }
        }
        store(idx, v);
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
        jsi::Array arr(rt_, n.children.size());
        jsi::Value arrVal(rt_, arr);
        store(idx, arrVal);
        for (size_t i = 0; i < n.children.size(); ++i) {
          arr.setValueAtIndex(rt_, i, materialize(n.children[i]));
        }
        return arrVal;
      }
      case CloneKind::Object: {
        jsi::Object obj(rt_);
        jsi::Value objVal(rt_, obj);
        store(idx, objVal);
        for (const auto &kv : n.props) {
          obj.setProperty(rt_, jsi::String::createFromUtf8(rt_, kv.first), materialize(kv.second));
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
          setFn.callWithThis(rt_, mapObj, materialize(kv.first), materialize(kv.second));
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
          addFn.callWithThis(rt_, setObj, materialize(itemIdx));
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

  jsi::Runtime &rt_;
  const CloneGraph &graph_;
  std::vector<jsi::ArrayBuffer> buffers_;
  std::vector<jsi::Value> materialized_;
  std::vector<uint8_t> has_materialized_;
};

} // namespace

CloneGraph structuredCloneSerialize(
    jsi::Runtime &rt,
    const jsi::Value &value,
    const jsi::Value *transfer_list) {
  CloneGraph graph;
  Serializer ser(rt, graph);
  ser.collectTransfers(transfer_list);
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
