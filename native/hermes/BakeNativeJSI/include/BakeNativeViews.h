// Runtime support for generated JSI glue (`<Name>ViewJSI.h`, docs/design/native-views.md): a
// native view's commands as JSI host functions under `globalThis.__bnViews.<View>`, each
// returning a Promise its platform settles once, from any thread.
//
// The glue reads `jsi::Value`s straight into C++ types (no `bake_value` tree, no JSON) and hands a
// `Promise` to the platform's command entry point (Swift through C++ interop, Kotlin through
// kolibri, Rust through `extern "C"`), which hops to main once and settles it. Settling posts to
// the engine's JS thread through the invoker its core installed (`bake_engine_set_js_invoker`), so
// a platform never touches the runtime off the JS thread.
//
// Header-only over bakenative_hermes.h; include path: native/hermes/BakeNativeJSI/include,
// native/hermes/BakeNativeHermes/include and the Hermes artifacts' include (jsi).
#pragma once
#include <jsi/jsi.h>

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <utility>

#include "bakenative_hermes.h"

namespace bake::views {

/// The promise of one command call. Copies share it; the first settle wins and later ones are
/// ignored; when the last copy goes unsettled the promise rejects with `E_DROPPED`. Any thread.
class Promise {
 public:
  explicit Promise(bake_js_promise *handle) : state_(std::make_shared<State>(handle)) {}

  void resolve() const { settle(nullptr); }
  void resolve(double value) const { settle(bake_value_new_number(value)); }
  void resolve(bool value) const { settle(bake_value_new_bool(value)); }
  void resolve(const std::string &value) const { settle(bake_value_new_string(value.data(), value.size())); }

  void reject(const std::string &code, const std::string &message) const {
    if (auto h = take()) bake_js_promise_reject(h, code.data(), code.size(), message.data(), message.size());
  }

  /// Hands the C handle to a platform that settles it itself (`bake_js_promise_resolve` /
  /// `_reject` / `_free`, e.g. a Rust `extern "C"` entry point); this Promise then does nothing.
  /// NULL when it was already settled or handed over.
  bake_js_promise *release() const { return take(); }

 private:
  struct State {
    explicit State(bake_js_promise *h) : handle(h) {}
    ~State() {
      if (auto h = handle.exchange(nullptr)) bake_js_promise_free(h);
    }
    std::atomic<bake_js_promise *> handle;
  };

  bake_js_promise *take() const { return state_ ? state_->handle.exchange(nullptr) : nullptr; }
  void settle(bake_value *value) const {
    if (auto h = take()) bake_js_promise_resolve(h, value);
    else if (value) bake_value_free(value);
  }

  std::shared_ptr<State> state_;
};

/// A command body: the JS arguments (`args[0]` is the node id) and the call's promise.
using Command = std::function<void(facebook::jsi::Runtime &rt, const facebook::jsi::Value *args, size_t count, Promise promise)>;

namespace detail {
inline facebook::jsi::Object child(facebook::jsi::Runtime &rt, facebook::jsi::Object &parent, const char *name) {
  auto value = parent.getProperty(rt, name);
  if (value.isObject()) return value.getObject(rt);
  facebook::jsi::Object fresh(rt);
  parent.setProperty(rt, name, fresh);
  return fresh;
}
}  // namespace detail

/// `globalThis.__bnViews.<view>.<command>(node, ...args)` -> Promise. JS thread, before the
/// bundle runs. `fn` runs on the JS thread; an exception it throws rejects the promise
/// (`E_INVALID` for a JS type error, `E_INTERNAL` otherwise). Throws a `jsi::JSError` when `rt`
/// is not an BakeNative engine or its core installed no invoker (nothing could settle the promise).
inline void define(facebook::jsi::Runtime &rt, const char *view, const char *command, unsigned argc, Command fn) {
  namespace jsi = facebook::jsi;
  bake_engine *engine = bake_engine_from_jsi(&rt);
  if (!engine) throw jsi::JSError(rt, std::string("__bnViews.") + view + ": not an BakeNative runtime");
  std::string label = std::string(view) + "." + command;
  auto host = jsi::Function::createFromHostFunction(
      rt, jsi::PropNameID::forUtf8(rt, command), argc,
      [engine, label, fn = std::move(fn)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        jsi::Value out;
        bake_js_promise *handle = bake_js_promise_new(engine, &out);
        if (!handle) throw jsi::JSError(rt, label + ": this runtime cannot settle native promises (no JS-thread invoker)");
        Promise promise(handle);
        try {
          fn(rt, args, count, promise);
        } catch (const jsi::JSError &e) {
          promise.reject("E_INVALID", label + ": " + e.getMessage());
        } catch (const std::exception &e) {
          promise.reject("E_INTERNAL", label + ": " + e.what());
        }
        return out;
      });
  auto global = rt.global();
  auto views = detail::child(rt, global, "__bnViews");
  auto object = detail::child(rt, views, view);
  object.setProperty(rt, command, host);
}

}  // namespace bake::views
