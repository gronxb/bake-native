// A small library in the place of an app's FormatJS library: its own copy of jsi.cpp, its own host
// functions, and errors of every kind. intl_library_tests.rs compiles it and loads it with the runtime.
#include <bake_intl_accept.h>
#include <bake_intl_library.h>
#include <stdexcept>
#include <string>
namespace jsi = facebook::jsi;
#define EXPORT extern "C" __attribute__((visibility("default")))

#ifndef STAND_IN_JSI
#define STAND_IN_JSI BAKE_JSI_VERSION
#endif

namespace {
struct Record final : jsi::HostObject {
  double value = 42;
};

template <typename Body>
void add(jsi::Runtime &rt, jsi::Object &to, const char *name, Body body) {
  to.setProperty(rt, name, jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, name), 1,
      [body](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) -> jsi::Value {
        return body(rt, args);
      }));
}

void addLocale(jsi::Runtime &rt) {
  auto locale = jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "Locale"), 0,
      [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) { return jsi::Value::undefined(); });
  add(rt, locale, "throwRange", [](jsi::Runtime &rt, const jsi::Value *) -> jsi::Value {
    throw jsi::JSError::createRangeError(rt, "bad locale");
  });
  add(rt, locale, "throwType", [](jsi::Runtime &rt, const jsi::Value *) -> jsi::Value {
    throw jsi::JSError::createTypeError(rt, "bad receiver");
  });
  add(rt, locale, "throwPlain", [](jsi::Runtime &rt, const jsi::Value *) -> jsi::Value {
    throw jsi::JSError(rt, "Expected plural locale JSON");
  });
  add(rt, locale, "throwStd", [](jsi::Runtime &, const jsi::Value *) -> jsi::Value {
    throw std::runtime_error("std text");
  });
  add(rt, locale, "throwValue", [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    throw jsi::JSError(rt, jsi::Value(rt, args[0]));
  });
  add(rt, locale, "callBack", [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    return args[0].asObject(rt).asFunction(rt).call(rt);
  });
  add(rt, locale, "replaceError", [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    try {
      return args[0].asObject(rt).asFunction(rt).call(rt);
    } catch (...) {
    }
    throw jsi::JSError::createRangeError(rt, "replaced");
  });
  add(rt, locale, "makeRecord", [](jsi::Runtime &rt, const jsi::Value *) -> jsi::Value {
    return jsi::Object::createFromHostObject(rt, std::make_shared<Record>());
  });
  add(rt, locale, "readRecord", [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    auto object = args[0].asObject(rt);
    if (!object.isHostObject<Record>(rt)) throw jsi::JSError(rt, "Invalid record");
    return jsi::Value(object.getHostObject<Record>(rt)->value);
  });
  // The host's rule for the name of a feature's library. Only the Android host opens one by name.
  add(rt, locale, "libraryFile", [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    return jsi::String::createFromUtf8(rt, bake::intl::libraryFile(rt, args[0].asString(rt).utf8(rt)));
  });
  // The Android host's search for a library that dlopen did not open, with dlopen's error. Returns the text for the log.
  add(rt, locale, "findLibrary", [](jsi::Runtime &rt, const jsi::Value *args) -> jsi::Value {
    static bake::intl::Libraries libraries;
    const std::string error = args[1].asString(rt).utf8(rt);
    const auto found = libraries.find(rt, args[0].asString(rt).utf8(rt),
        [&](const std::string &file) { return bake::intl::notOpened(file, error.c_str()); });
    return jsi::String::createFromUtf8(rt, found.missing);
  });
  // A function made during a call must stay guarded after that call.
  add(rt, locale, "makeThrower", [](jsi::Runtime &rt, const jsi::Value *) -> jsi::Value {
    return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "late"), 0,
        [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
          throw jsi::JSError::createRangeError(rt, "late");
        });
  });
  rt.global().getPropertyAsObject(rt, "Intl").setProperty(rt, "Locale", locale);
}
}  // namespace

// Like the generated installer: it holds one API, and does nothing for another.
static void install(jsi::Runtime &rt, const std::string &version, jsi::Array &, jsi::Array &apis) {
  if (version != "1") throw jsi::JSError::createRangeError(rt, "Rebuild the host for this version");
  auto count = rt.global().getProperty(rt, "installs");
  if (count.isNumber()) rt.global().setProperty(rt, "installs", count.getNumber() + 1);
  for (size_t i = 0; i < apis.size(rt); ++i)
    if (apis.getValueAtIndex(rt, i).asString(rt).utf8(rt) == "Locale") addLocale(rt);
}

EXPORT void bake_app_install_intl(jsi::Runtime &host, const std::string &version, jsi::Array &locales, jsi::Array &apis) {
#ifdef STAND_IN_WITHOUT_WRAPPER
  install(host, version, locales, apis);
#else
  // The host's version check. Only the Android host calls it before the library, so here the library calls it.
  bake::own_jsi::guarded(host, [&](jsi::Runtime &rt) {
    bake::intl::accept(rt, {install, STAND_IN_JSI})(rt, version, locales, apis);
  });
#endif
}
