#include "bake_clone_internal.h"

#include <cstring>
#include <optional>
#include <utility>
#include <vector>

namespace bake::clone_internal {

namespace jsi = facebook::jsi;

namespace {

class Deserializer {
public:
  Deserializer(jsi::Runtime &rt, const CloneGraph &graph)
      : rt_(rt),
        graph_(graph),
        budget_{clone_codec::kMaxCloneDepth + 4, clone_codec::kMaxCloneNodes},
        materialized_(graph.nodes.size()),
        has_materialized_(graph.nodes.size(), 0) {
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
    if (budget_.checkDepth(depth) != clone_codec::CloneLimitStatus::Ok) {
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
        const char *safeCtor = n.has_errors ? "AggregateError" : clone_codec::allowedErrorCtorName(n.str2);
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
  clone_codec::CloneBudget budget_;
  std::optional<jsi::Function> object_ctor_;
  std::optional<jsi::Function> define_property_;
  std::optional<jsi::Function> object_create_;
  std::vector<jsi::ArrayBuffer> buffers_;
  std::vector<jsi::Value> materialized_;
  std::vector<uint8_t> has_materialized_;
};

} // namespace

jsi::Value deserializeCloneGraph(jsi::Runtime &rt, const CloneGraph &graph) {
  Deserializer deser(rt, graph);
  return deser.materialize(0);
}

} // namespace bake::clone_internal
