#pragma once

#include <jsi/jsi.h>
#include <memory>
#include <string>
#include <vector>

namespace bake::intl {
namespace jsi = facebook::jsi;
using Install = void (*)(jsi::Runtime &, const std::string &, jsi::Array &, jsi::Array &);
/** The installer of the app's Intl library. Null when the binary has no such library, and why, for the log. */
struct Found {
  Install install = nullptr;
  std::string missing = "Rebuild the native host with the bundle's Intl extensions";
};
/** Looks for the library that the bundle names, empty when it names none. Throws for one that is there and unusable. */
using Find = Found (*)(jsi::Runtime &, const std::string &library);

// No JSI roots in a getter's captures. The host may run several independent bundles.
struct Plan {
  std::string version;
  std::vector<std::string> tags;
  std::string library;
  Find find;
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
// omitted locales need a default: the system's language, as on the web, and not the app's
// (`__bnIntlLocale`, chosen by bake-core among the packs). Locale and supportedValuesOf take none.
inline jsi::Object withDefault(jsi::Runtime &rt, const jsi::Object &ctor, const std::string &fallback) {
  jsi::Object handler(rt);
  handler.setProperty(rt, "construct", jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, "construct"), 3,
      [fallback](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
        if (n != 3) throw jsi::JSError(rt, "Invalid Intl construction");
        auto params = args[1].asObject(rt).asArray(rt);
        if (!params.size(rt) || params.getValueAtIndex(rt, 0).isUndefined()) {
          auto locale = rt.global().getProperty(rt, "__bakeLocale");
          if (!locale.isString()) locale = rt.global().getProperty(rt, "__bnIntlLocale");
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

// An update may name an API that this binary does not have. The property then goes away, as in an engine without the
// API, so that a `typeof` check takes its fallback. It is gone after the first read, so the log says it once.
inline jsi::Value absent(jsi::Runtime &rt, const jsi::Object &intl, const std::string &api, const std::string &why) {
  auto global = rt.global();
  global.getPropertyAsObject(rt, "Reflect").getPropertyAsFunction(rt, "deleteProperty")
      .call(rt, intl, jsi::String::createFromUtf8(rt, api));
  auto console = global.getProperty(rt, "console");
  if (console.isObject())
    console.asObject(rt).getPropertyAsFunction(rt, "warn")
        .call(rt, jsi::String::createFromUtf8(rt, "Intl." + api + " is undefined. " + why));
  return jsi::Value::undefined();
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
        std::string missing;
        try {
          auto found = plan->find(rt, plan->library);
          missing = found.missing;
          if (found.install) {
            jsi::Array tags(rt, plan->tags.size()), names(rt, 1);
            for (size_t i = 0; i < plan->tags.size(); ++i)
              tags.setValueAtIndex(rt, i, jsi::String::createFromUtf8(rt, plan->tags[i]));
            names.setValueAtIndex(rt, 0, jsi::String::createFromUtf8(rt, api));
            found.install(rt, plan->version, tags, names);
            auto value = intl.getProperty(rt, api.c_str());
            if (!value.isUndefined()) {
              if (api == "Locale" || api == "supportedValuesOf") return value;
              auto wrapped = withDefault(rt, value.asObject(rt), plan->tags.front());
              define(rt, intl, api, wrapped);
              return wrapped;
            }
            missing = "Rebuild the host for Intl." + api;
          }
        } catch (...) {
          defer(rt, plan, api);
          throw;
        }
        return absent(rt, intl, api, missing);
      }));
  rt.global().getPropertyAsObject(rt, "Object").getPropertyAsFunction(rt, "defineProperty")
      .call(rt, rt.global().getPropertyAsObject(rt, "Intl"), jsi::String::createFromUtf8(rt, api), desc);
}

inline void bind(jsi::Runtime &rt, Find find) {
  rt.global().setProperty(rt, "__bnPrepareIntl", jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forAscii(rt, "__bnPrepareIntl"), 3,
      [find](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) {
        if (n != 3 && n != 4) throw jsi::JSError(rt, "Expected Intl version, locales and APIs");
        auto tags = args[1].asObject(rt).asArray(rt);
        auto apis = args[2].asObject(rt).asArray(rt);
        if (!tags.size(rt)) throw jsi::JSError(rt, "Expected Intl locales");
        auto plan = std::make_shared<Plan>();
        plan->find = find;
        if (n == 4) plan->library = args[3].asString(rt).utf8(rt);
        plan->version = args[0].asString(rt).utf8(rt);
        for (size_t i = 0; i < tags.size(rt); ++i)
          plan->tags.push_back(tags.getValueAtIndex(rt, i).asString(rt).utf8(rt));
        for (size_t i = 0; i < apis.size(rt); ++i)
          defer(rt, plan, apis.getValueAtIndex(rt, i).asString(rt).utf8(rt));
        return jsi::Value::undefined();
      }));
}
} // namespace bake::intl
