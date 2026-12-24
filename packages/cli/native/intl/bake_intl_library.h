// The app's Intl library carries its own copy of jsi.cpp, so the host needs no exported symbol. Its
// jsi::JSError is then another C++ type than Hermes' own: an error it throws would arrive in
// JavaScript as "Exception in HostFunction". Here Hermes throws the value instead, and that error
// passes through this library's frames untouched.
#pragma once
#include <bake_jsi_version.h>
#include <cstring>
#include <jsi/decorator.h>
#include <typeinfo>

namespace bake::own_jsi {
namespace jsi = facebook::jsi;

/** Throws `value` as an error of Hermes. If the throw function itself fails (it cannot be compiled, or it
 * throws something else), JavaScript gets that error and the original message is lost. */
inline void throwThroughHermes(jsi::Runtime &rt, const jsi::Value &value) {
  static constexpr jsi::UUID key{0x6f0d2f1a, 0x0c0e, 0x4b57, 0x9a51, 0x5d3b1f0e7c42};
  auto thrower = std::static_pointer_cast<jsi::Function>(rt.getRuntimeData(key));
  if (!thrower) {
    thrower = std::make_shared<jsi::Function>(
        rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>("(function (error) { throw error })"),
                              "bake:intl-throw").asObject(rt).asFunction(rt));
    rt.setRuntimeData(key, thrower);
  }
  thrower->call(rt, value);
}

/** Runs `body` with a runtime whose host functions are guarded too, and hands its errors to Hermes. */
template <typename Body>
auto guarded(jsi::Runtime &rt, Body &&body) -> decltype(body(rt));

/** Lives only during one call: no function or object of the library may keep it. */
class GuardedRuntime final : public jsi::RuntimeDecorator<jsi::Runtime> {
 public:
  explicit GuardedRuntime(jsi::Runtime &rt) : RuntimeDecorator(rt) {}

 protected:
  jsi::Function createFunctionFromHostFunction(
      const jsi::PropNameID &name, unsigned count, jsi::HostFunctionType body) override {
    return jsi::Function::createFromHostFunction(plain(), name, count,
        [body = std::move(body)](jsi::Runtime &rt, const jsi::Value &self, const jsi::Value *args, size_t n) {
          return guarded(rt, [&](jsi::Runtime &guard) { return body(guard, self, args, n); });
        });
  }
  // FormatJS' host objects only own a Rust record: they have no getter or setter that could throw.
  jsi::Object createObject(std::shared_ptr<jsi::HostObject> object) override {
    return jsi::Object::createFromHostObject(plain(), std::move(object));
  }
  std::shared_ptr<jsi::HostObject> getHostObject(const jsi::Object &object) override {
    return object.getHostObject(plain());
  }
};

template <typename Body>
auto guarded(jsi::Runtime &rt, Body &&body) -> decltype(body(rt)) {
  try {
    GuardedRuntime guard(rt);
    return body(static_cast<jsi::Runtime &>(guard));
  } catch (const jsi::JSError &error) {
    throwThroughHermes(rt, error.value());
    throw;
  } catch (const std::exception &error) {
    // Where both libraries share one C++ runtime (macOS), Hermes' own JSError also arrives here.
    if (!std::strcmp(typeid(error).name(), typeid(jsi::JSError).name())) throw;
    throwThroughHermes(rt, jsi::JSError(rt, std::string("Exception in HostFunction: ") + error.what()).value());
    throw;
  }
}
}  // namespace bake::own_jsi
