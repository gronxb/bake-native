#include "bake_clone_internal.h"

#include <cmath>
#include <utility>

namespace bake {

namespace jsi = facebook::jsi;

namespace clone_internal {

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
  return clone_codec::readBoundedSizeDouble(v.getNumber(), max_val, out);
}

bool isRevokedProxyError(const jsi::JSError &err) {
  return clone_codec::isRevokedProxyMessage(err.getMessage());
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

} // namespace clone_internal

CloneGraph structuredCloneSerialize(
    jsi::Runtime &rt,
    const jsi::Value &value,
    const jsi::Value *transfer_list,
    bool allow_array_transfer) {
  CloneGraph graph;
  clone_internal::CloneSerializer ser(rt, graph);
  ser.collectTransfers(transfer_list, allow_array_transfer);
  ser.serialize(value, 0);
  ser.detachTransfers();
  return graph;
}

jsi::Value structuredCloneDeserialize(
    jsi::Runtime &rt,
    const CloneGraph &graph) {
  if (graph.empty()) return jsi::Value::undefined();
  return clone_internal::deserializeCloneGraph(rt, graph);
}

} // namespace bake
