#pragma once

#include <bake_jsi_version.h>
#include <cstring>
#include <jsi/jsi.h>
#include <memory>
#include <string>
#include <vector>

namespace bake::intl {
namespace jsi = facebook::jsi;
using Install = void (*)(jsi::Runtime &, const std::string &, jsi::Array &, jsi::Array &);

// The installer of a separately built Intl library, and the JSI version that library was compiled
// from (its `bake_app_intl_jsi`). The library brings its own copy of jsi.cpp, so its calls fit this
// host only when both use the same JSI headers.
struct Library {
  Install install = nullptr;
  const char *jsi = nullptr;
};

/** The library's installer, or null when none was found. Throws before the first call into a library of another JSI. */
inline Install accept(jsi::Runtime &rt, const Library &library) {
  if (!library.install || (library.jsi && !std::strcmp(library.jsi, BAKE_JSI_VERSION))) return library.install;
  throw jsi::JSError(rt, std::string("This app's Intl library was built with JSI ") +
      (library.jsi ? library.jsi : "of an unknown version") + ", and this host has JSI " BAKE_JSI_VERSION
      ". Use the same BakeNative version for the bake-native package and the host, then rebuild the app.");
}

// No JSI roots in a getter's captures. The host may run several independent bundles.
struct Plan {
  std::string version;
  std::vector<std::string> tags;
  Install install;
};

template <typename T>
inline void define(jsi::Runtime &rt, const jsi::Object &object, const std::string &key, const T &value) {
  jsi::Object desc(rt);
  desc.setProperty(rt, "value", value);
  desc.setProperty(rt, "configurable", true);
  desc.setProperty(rt, "writable", true);
  desc.setProperty(rt, "enumerable", false);
  rt.global().getPropertyAsObject(rt, "Object").getPropertyAsFunction(rt, "defineProperty")
      .call(rt, object, jsi::String::createFromUtf8(rt, key), desc);
}

// Preserve the SDK's static methods, prototype and subclass construction. Only
// omitted locales need the app default. Locale and supportedValuesOf take no default.
inline jsi::Object withDefault(jsi::Runtime &rt, const jsi::Object &ctor, const std::string &fallback) {
  jsi::Object handler(rt);
  handler.setProperty(rt, "construct", jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, "construct"), 3,
      [fallback](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
        if (n != 3) throw jsi::JSError(rt, "Invalid Intl construction");
        auto params = args[1].asObject(rt).asArray(rt);
        if (!params.size(rt) || params.getValueAtIndex(rt, 0).isUndefined()) {
          auto locale = rt.global().getProperty(rt, "__bakeLocale");
          if (!locale.isString()) {
            auto app = rt.global().getProperty(rt, "__bakeAppLocale");
            if (app.isObject()) locale = app.asObject(rt).getProperty(rt, "tag");
          }
          if (!locale.isString()) locale = jsi::String::createFromUtf8(rt, fallback);
          params.setProperty(rt, "0", std::move(locale));
        }
        return rt.global().getPropertyAsObject(rt, "Reflect").getPropertyAsFunction(rt, "construct")
            .call(rt, args[0], params, args[2]);
      }));
  auto wrapped = rt.global().getPropertyAsFunction(rt, "Proxy").callAsConstructor(rt, ctor, handler).asObject(rt);
  define(rt, ctor.getPropertyAsObject(rt, "prototype"), "constructor", wrapped);
  return wrapped;
}

inline void defer(jsi::Runtime &rt, const std::shared_ptr<const Plan> &plan, const std::string &api) {
  jsi::Object desc(rt);
  desc.setProperty(rt, "configurable", true);
  desc.setProperty(rt, "set", jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, "setIntl"), 1,
      [api](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) {
        if (n) define(rt, rt.global().getPropertyAsObject(rt, "Intl"), api, args[0]);
        return jsi::Value::undefined();
      }));
  desc.setProperty(rt, "get", jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, "getIntl"), 0,
      [api, plan](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        auto intl = rt.global().getPropertyAsObject(rt, "Intl");
        // Remove the getter before entering the SDK. A failed pack load must
        // never leave a partially populated registry visible to the app.
        define(rt, intl, api, jsi::Value::undefined());
        try {
          jsi::Array tags(rt, plan->tags.size()), names(rt, 1);
          for (size_t i = 0; i < plan->tags.size(); ++i)
            tags.setValueAtIndex(rt, i, jsi::String::createFromUtf8(rt, plan->tags[i]));
          names.setValueAtIndex(rt, 0, jsi::String::createFromUtf8(rt, api));
          plan->install(rt, plan->version, tags, names);
          auto ctor = intl.getPropertyAsFunction(rt, api.c_str());
          if (api == "Locale" || api == "supportedValuesOf") return ctor;
          auto wrapped = withDefault(rt, ctor, plan->tags.front());
          define(rt, intl, api, wrapped);
          return wrapped;
        } catch (...) {
          defer(rt, plan, api);
          throw;
        }
      }));
  rt.global().getPropertyAsObject(rt, "Object").getPropertyAsFunction(rt, "defineProperty")
      .call(rt, rt.global().getPropertyAsObject(rt, "Intl"), jsi::String::createFromUtf8(rt, api), desc);
}

inline void bind(jsi::Runtime &rt, Install install) {
  rt.global().setProperty(rt, "__bnPrepareIntl", jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, "__bnPrepareIntl"), 3,
      [install](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) {
        if (n != 3) throw jsi::JSError(rt, "Expected Intl version, locales and APIs");
        auto tags = args[1].asObject(rt).asArray(rt);
        auto apis = args[2].asObject(rt).asArray(rt);
        if (!tags.size(rt)) throw jsi::JSError(rt, "Expected Intl locales");
        auto plan = std::make_shared<Plan>();
        plan->install = install;
        plan->version = args[0].asString(rt).utf8(rt);
        for (size_t i = 0; i < tags.size(rt); ++i)
          plan->tags.push_back(tags.getValueAtIndex(rt, i).asString(rt).utf8(rt));
        for (size_t i = 0; i < apis.size(rt); ++i)
          defer(rt, plan, apis.getValueAtIndex(rt, i).asString(rt).utf8(rt));
        return jsi::Value::undefined();
      }));
}
} // namespace bake::intl
