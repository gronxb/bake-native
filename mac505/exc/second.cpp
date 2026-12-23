// Stands in for the FormatJS library: built on its own, with the JSI headers and libhost.so's
// exported names only. The control build (-DOWN_JSI) carries its own copy of JSI instead.
#include <jsi/jsi.h>
#include <stdexcept>
#include <string>
namespace jsi = facebook::jsi;
#define EXPORT extern "C" __attribute__((visibility("default")))

static int live = 0;
struct Guard {
  std::string text = "a string long enough to live on the heap, not in the object";
  Guard() { ++live; }
  ~Guard() { --live; }
};

template <typename F>
static void bind(jsi::Runtime &rt, const char *name, unsigned count, F body) {
  rt.global().setProperty(rt, name, jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, name), count,
      [body](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) -> jsi::Value {
        Guard guard;
        return body(rt, args);
      }));
}

EXPORT int second_live_guards() { return live; }

EXPORT void second_throw_direct(jsi::Runtime &rt) {
  Guard guard;
  throw jsi::JSError(rt, "direct");
}

EXPORT void second_install(jsi::Runtime &rt) {
  bind(rt, "throwRange", 0, [](jsi::Runtime &rt, const jsi::Value *) -> jsi::Value {
    throw jsi::JSError::createRangeError(rt, "bad locale");
  });
  bind(rt, "throwValue", 1, [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    throw jsi::JSError(rt, jsi::Value(rt, args[0]));
  });
  // The JavaScript error starts in Hermes, and this library catches it.
  bind(rt, "catchCallback", 1, [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    try {
      args[0].asObject(rt).asFunction(rt).call(rt);
      return jsi::String::createFromAscii(rt, "nothing thrown");
    } catch (const jsi::JSError &e) {
      return jsi::String::createFromUtf8(rt, "JSError " + e.getMessage());
    } catch (const std::exception &e) {
      return jsi::String::createFromUtf8(rt, std::string("only std::exception ") + e.what());
    } catch (...) {
      return jsi::String::createFromAscii(rt, "only catch (...)");
    }
  });
  // The JavaScript error passes through this library's frames.
  bind(rt, "passCallback", 1, [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    return args[0].asObject(rt).asFunction(rt).call(rt);
  });
  // Not judged: std::runtime_error has a separate type in each static libc++.
  bind(rt, "throwStd", 0, [](jsi::Runtime &, const jsi::Value *) -> jsi::Value {
    throw std::runtime_error("std text");
  });
}
