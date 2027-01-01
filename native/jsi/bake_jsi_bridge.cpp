#include "bake_jsi_internal.h"

#include <cstring>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bake {

namespace jsi = facebook::jsi;

namespace {

// Every call of the host into JavaScript that can throw has one: the microtasks run after an error too, as in a browser.
// The host gets that error, and not one of a microtask. Without an error `drainNow` lets the one of a microtask through.
struct MicrotaskDrainGuard {
  jsi::Runtime &rt;
  const bool *closed;
  bool drained = false;

  ~MicrotaskDrainGuard() noexcept {
    if (!drained && !(closed && *closed)) {
      try {
        rt.drainMicrotasks();
      } catch (...) {
      }
    }
  }

  void drainNow() {
    drained = true;
    if (!(closed && *closed)) rt.drainMicrotasks();
  }
};

class OwnedBuffer final : public jsi::Buffer {
public:
  OwnedBuffer(const uint8_t *bytes, size_t len) : data_(bytes, bytes + len) {}
  size_t size() const override { return data_.size(); }
  const uint8_t *data() const override { return data_.data(); }

private:
  std::vector<uint8_t> data_;
};

} // namespace

namespace detail {

void installHostBridgeBindings(jsi::Runtime &rt, jsi::Object &bnObj, HostBridgeContext ctx) {
  jsi_core::RequestIdSequence *request_ids =
      ctx.request_ids ? ctx.request_ids : &jsi_core::sharedRequestIdSequence();

  // Host module & view command invokers (direct JSI values, zero JSON)
  bnObj.setProperty(
      rt,
      "invokeModule",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "invokeModule"),
          3,
          [env = ctx.env, request_ids, register_promise = ctx.register_promise](
              jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[0].isString() || !args[1].isString()) {
              throw jsi::JSError(rt, "__bn.invokeModule: module and method required");
            }
            if (!env.invoke_module) {
              throw jsi::JSError(rt, "Native module host bridge not installed");
            }
            std::string mod = args[0].getString(rt).utf8(rt);
            std::string meth = args[1].getString(rt).utf8(rt);
            bake_jsi_value args_val;
            args_val.kind = BAKE_JSI_ARRAY;
            if (count == 3 && args[2].isObject() && args[2].getObject(rt).isArray(rt)) {
              args_val = jsiToValue(rt, args[2]);
            } else if (count >= 3 && !(count == 3 && (args[2].isUndefined() || args[2].isNull()))) {
              args_val.items.reserve(count - 2);
              for (size_t i = 2; i < count; ++i) {
                args_val.items.push_back(jsiToValue(rt, args[i]));
              }
            }
            uint32_t req_id = request_ids->next();
            bake_jsi_value sync_val;
            std::string err;
            int mode = env.invoke_module(env.ctx, req_id, mod.c_str(), meth.c_str(), &args_val, &sync_val, &err);
            if (mode < 0 || !err.empty()) {
              throw jsi::JSError(
                  rt, hostError(rt, err.empty() ? "native module error" : err, jsi_core::ErrorSource::SyncModule));
            }
            if (mode == 2) {
              // Async promise settled later via settlePromise(req_id, ok, value, err)
              jsi::Function promiseCtor = rt.global().getPropertyAsFunction(rt, "Promise");
              return promiseCtor.callAsConstructor(
                  rt,
                  jsi::Function::createFromHostFunction(
                      rt,
                      jsi::PropNameID::forAscii(rt, "executor"),
                      2,
                      [register_promise, req_id](
                          jsi::Runtime &rt2, const jsi::Value &, const jsi::Value *pargs, size_t) -> jsi::Value {
                        if (register_promise) {
                          register_promise(
                              req_id,
                              std::make_shared<jsi::Function>(pargs[0].getObject(rt2).getFunction(rt2)),
                              std::make_shared<jsi::Function>(pargs[1].getObject(rt2).getFunction(rt2)),
                              true);
                        }
                        return jsi::Value::undefined();
                      }));
            }
            return valueToJsi(rt, &sync_val);
          }));

  bnObj.setProperty(
      rt,
      "invokeViewCommand",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "invokeViewCommand"),
          4,
          [env = ctx.env, request_ids, register_promise = ctx.register_promise](
              jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3 || !args[1].isString() || !args[2].isString()) {
              throw jsi::JSError(rt, "__bn.invokeViewCommand: invalid arguments");
            }
            if (!env.invoke_view_command) {
              throw jsi::JSError(rt, "Native view command bridge not installed");
            }
            double node_key = args[0].isNumber() ? args[0].getNumber() : node_event_key(unwrapNode(rt, args[0]));
            std::string view_name = args[1].getString(rt).utf8(rt);
            std::string cmd_name = args[2].getString(rt).utf8(rt);
            bake_jsi_value args_val;
            args_val.kind = BAKE_JSI_ARRAY;
            if (count == 4 && args[3].isObject() && args[3].getObject(rt).isArray(rt)) {
              args_val = jsiToValue(rt, args[3]);
            } else if (count >= 4 && !(count == 4 && (args[3].isUndefined() || args[3].isNull()))) {
              args_val.items.reserve(count - 3);
              for (size_t i = 3; i < count; ++i) {
                args_val.items.push_back(jsiToValue(rt, args[i]));
              }
            }
            uint32_t req_id = request_ids->next();
            bake_jsi_value sync_val;
            std::string err;
            int mode = env.invoke_view_command(
                env.ctx, req_id, node_key, view_name.c_str(), cmd_name.c_str(), &args_val, &sync_val, &err);
            if (!err.empty()) {
              throw jsi::JSError(rt, err);
            }
            if (mode == 2) {
              jsi::Function promiseCtor = rt.global().getPropertyAsFunction(rt, "Promise");
              return promiseCtor.callAsConstructor(
                  rt,
                  jsi::Function::createFromHostFunction(
                      rt,
                      jsi::PropNameID::forAscii(rt, "executor"),
                      2,
                      [register_promise, req_id](
                          jsi::Runtime &rt2, const jsi::Value &, const jsi::Value *pargs, size_t) -> jsi::Value {
                        if (register_promise) {
                          register_promise(
                              req_id,
                              std::make_shared<jsi::Function>(pargs[0].getObject(rt2).getFunction(rt2)),
                              std::make_shared<jsi::Function>(pargs[1].getObject(rt2).getFunction(rt2)),
                              false);
                        }
                        return jsi::Value::undefined();
                      }));
            }
            return valueToJsi(rt, &sync_val);
          }));

  // Every host in this binary stops at a redirect when HttpStream.open says `redirect: 'error'`.
  bnObj.setProperty(rt, "fetchRedirect", true);

  // Host fetch transport hook (direct headers object, zero JSON)
  bnObj.setProperty(
      rt,
      "fetchStart",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "fetchStart"),
          4,
          [env = ctx.env, request_ids, register_fetch = ctx.register_fetch, erase_fetch = ctx.erase_fetch](
              jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string url = (count >= 1 && args[0].isString()) ? args[0].getString(rt).utf8(rt) : "";
            std::string method = (count >= 2 && args[1].isString()) ? args[1].getString(rt).utf8(rt) : "GET";
            bake_jsi_value headers_val;
            headers_val.kind = BAKE_JSI_OBJECT;
            if (count >= 3 && args[2].isObject() && !args[2].getObject(rt).isArray(rt)) {
              headers_val = jsiToValue(rt, args[2]);
            }
            std::string body = (count >= 4 && args[3].isString()) ? args[3].getString(rt).utf8(rt) : "";
            uint32_t req_id = request_ids->next();
            auto reject_slot = std::make_shared<std::shared_ptr<jsi::Function>>();
            jsi::Function promiseCtor = rt.global().getPropertyAsFunction(rt, "Promise");
            jsi::Value promise = promiseCtor.callAsConstructor(
                rt,
                jsi::Function::createFromHostFunction(
                    rt,
                    jsi::PropNameID::forAscii(rt, "executor"),
                    2,
                    [register_fetch, req_id, reject_slot](
                        jsi::Runtime &rt2, const jsi::Value &, const jsi::Value *pargs, size_t) -> jsi::Value {
                      auto resolve_fn = std::make_shared<jsi::Function>(pargs[0].getObject(rt2).getFunction(rt2));
                      auto reject_fn = std::make_shared<jsi::Function>(pargs[1].getObject(rt2).getFunction(rt2));
                      *reject_slot = reject_fn;
                      if (register_fetch) {
                        register_fetch(req_id, std::move(resolve_fn), std::move(reject_fn));
                      }
                      return jsi::Value::undefined();
                    }));
            if (env.fetch_start) {
              env.fetch_start(env.ctx, req_id, url.c_str(), method.c_str(), &headers_val, body.c_str());
            } else {
              if (erase_fetch) erase_fetch(req_id);
              if (*reject_slot) {
                jsi::Function errCtor = rt.global().getPropertyAsFunction(rt, "TypeError");
                jsi::Value errObj = errCtor.callAsConstructor(
                    rt, jsi::String::createFromUtf8(rt, "fetch transport not installed"));
                (*reject_slot)->call(rt, errObj);
              }
              rt.drainMicrotasks();
            }
            return promise;
          }));

  bnObj.setProperty(
      rt,
      "invokeHostEvent",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "invokeHostEvent"),
          2,
          [closed = ctx.env.closed](
              jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) return jsi::Value::undefined();
            jsi::String name = args[0].getString(rt);
            jsi::Value payload = (count >= 2) ? jsi::Value(rt, args[1]) : jsi::Value::undefined();
            jsi::Value bnFn = rt.global().getProperty(rt, "__bnHostEvent");
            if (bnFn.isObject() && bnFn.getObject(rt).isFunction(rt)) {
              bnFn.getObject(rt).getFunction(rt).call(rt, name, jsi::Value(rt, payload));
            }
            jsi::Value bakeFn = rt.global().getProperty(rt, "__bakeHostEvent");
            if (bakeFn.isObject() && bakeFn.getObject(rt).isFunction(rt)) {
              bakeFn.getObject(rt).getFunction(rt).call(rt, name, jsi::Value(rt, payload));
            }
            if (!(closed && *closed)) rt.drainMicrotasks();
            return jsi::Value::undefined();
          }));
}

} // namespace detail

void JsiBridge::drainMicrotasks() {
  if (!(env_.closed && *env_.closed)) rt_.drainMicrotasks();
}

void JsiBridge::evalBundle(const uint8_t *bytes, size_t len, const std::string &source_url) {
  auto buf = std::make_shared<OwnedBuffer>(bytes, len);
  MicrotaskDrainGuard guard{rt_, env_.closed};
  rt_.evaluateJavaScript(buf, source_url);
  guard.drainNow();
}

namespace {

const bake_jsi_value *field(const bake_jsi_value *extra, const char *key) {
  if (!extra || extra->kind != BAKE_JSI_OBJECT) return nullptr;
  for (size_t i = 0; i < extra->keys.size() && i < extra->items.size(); i++) {
    if (extra->keys[i] == key) return &extra->items[i];
  }
  return nullptr;
}

// Tells the core about a `keydown` before the page hears of it. Hosts report hardware keys to the
// core themselves; typing on a soft keyboard is only seen here.
void noteKeyDown(void *core, const char *type, const bake_jsi_value *extra) {
  if (std::strcmp(type, "keydown") != 0) return;
  bool shortcut = false;
  for (const char *key : {"ctrlKey", "altKey", "metaKey"}) {
    const bake_jsi_value *held = field(extra, key);
    shortcut |= held && held->kind == BAKE_JSI_BOOL && held->boolean != 0;
  }
  bake_jsi_core_note_key_down(core, shortcut ? 1 : 0);
}

jsi::Value keyPayload(jsi::Runtime &rt, const bake_jsi_key_event &event) {
  jsi::Object obj(rt);
  obj.setProperty(rt, "key", jsi::String::createFromUtf8(rt, event.key, event.key_len));
  obj.setProperty(rt, "code", jsi::String::createFromUtf8(rt, event.code, event.code_len));
  obj.setProperty(rt, "keyCode", static_cast<double>(event.key_code));
  obj.setProperty(rt, "shiftKey", event.shift != 0);
  obj.setProperty(rt, "ctrlKey", event.ctrl != 0);
  obj.setProperty(rt, "altKey", event.alt != 0);
  obj.setProperty(rt, "metaKey", event.meta != 0);
  obj.setProperty(rt, "isComposing", event.is_composing != 0);
  obj.setProperty(rt, "repeat", event.repeat != 0);
  return obj;
}

const double *numberField(const bake_jsi_value *extra, const char *key) {
  const bake_jsi_value *value = field(extra, key);
  return value && value->kind == BAKE_JSI_NUMBER ? &value->number : nullptr;
}

// A host counts an offset from the left and from the top. JavaScript gets `scrollLeft` and `scrollTop`, which count from
// the start of the content. `pageX` has the offset of the page in it, also when the pointer is over no node. A page never
// starts at its lower end, so `pageY` is right as it is.
void countFromStart(jsi::Runtime &rt, void *core, const JsiStartsAtAnEnd *at_an_end, bake_node *node, const char *type,
                    const bake_jsi_value *extra, const jsi::Value &made, double &payload) {
  if (!at_an_end || (!at_an_end->page && !at_an_end->a_box)) return;
  const bool scroll = std::strcmp(type, "scroll") == 0;
  if ((!scroll && !at_an_end->page) || !made.isObject()) return;
  const char *key = scroll ? "x" : "pageX";
  const double *x = numberField(extra, key);
  const double *y = scroll ? numberField(extra, "y") : nullptr;
  const double *client = scroll ? nullptr : numberField(extra, "clientX");
  if (!x || (!scroll && !client)) return;
  // The offset of this event, not the one that the core has: a host rounds the start of the content to its pixels.
  const double at[2] = {client ? *x - *client : *x, y ? *y : 0};
  double way[2] = {at[0], at[1]};
  bake_jsi_core_scroll_from_start(core, scroll ? node : bake_jsi_core_root(core), way);
  // The core counts in single precision. What starts at its upper left corner keeps the number of the host.
  const auto changed = [&](int axis) { return way[axis] != static_cast<double>(static_cast<float>(at[axis])); };
  if (changed(0)) made.getObject(rt).setProperty(rt, key, client ? *client + way[0] : way[0]);
  if (y && changed(1)) {
    made.getObject(rt).setProperty(rt, "y", way[1]);
    payload = way[1];
  }
}

} // namespace

int JsiBridge::dispatchEvent(bake_node *node, const char *type, double payload, const bake_jsi_value *extra,
                             const bake_jsi_key_event *key) {
  if (!type || type[0] == '\0') {
    return 0;
  }
  // The host reports after its commit. What a media query listener waits for comes first, as in a browser.
  if (!node && std::strcmp(type, "layout") == 0 && bake_jsi_core_take_media_report(doc_.ctx)) {
    dispatchHostEvent("__bakeMedia", nullptr);
    // A listener can have closed the page.
    if (env_.closed && *env_.closed) return 0;
  }
  if (key) {
    if (key->down) bake_jsi_core_note_key_down(doc_.ctx, key->ctrl || key->alt || key->meta);
  } else {
    noteKeyDown(doc_.ctx, type, extra);
  }
  jsi::Value fnVal = rt_.global().getProperty(rt_, "__bnDispatch");
  if (!fnVal.isObject() || !fnVal.getObject(rt_).isFunction(rt_)) {
    return 0;
  }
  jsi::Function fn = fnVal.getObject(rt_).getFunction(rt_);
  jsi::Value extraVal = key ? keyPayload(rt_, *key) : detail::valueToJsi(rt_, extra);
  if (!key) countFromStart(rt_, doc_.ctx, starts_at_an_end_, node, type, extra, extraVal, payload);
  MicrotaskDrainGuard guard{rt_, env_.closed};
  jsi::Value res = fn.call(
      rt_,
      jsi::Value(node_event_key(node)),
      jsi::String::createFromUtf8(rt_, type),
      jsi::Value(payload),
      extraVal);
  guard.drainNow();
  if (res.isNumber()) {
    return static_cast<int>(res.getNumber());
  }
  if (res.isBool()) {
    return res.getBool() ? 1 : 0;
  }
  return 0;
}

void JsiBridge::dispatchHostEvent(const char *name, const bake_jsi_value *payload) {
  std::string evName = name ? name : "";
  jsi::Value val = detail::valueToJsi(rt_, payload);

  MicrotaskDrainGuard guard{rt_, env_.closed};
  jsi::Value bnFn = rt_.global().getProperty(rt_, "__bnHostEvent");
  if (bnFn.isObject() && bnFn.getObject(rt_).isFunction(rt_)) {
    bnFn.getObject(rt_).getFunction(rt_).call(
        rt_,
        jsi::String::createFromUtf8(rt_, evName),
        jsi::Value(rt_, val));
  }

  // The first listener can have closed the page.
  if (env_.closed && *env_.closed) return;
  jsi::Value bakeFn = rt_.global().getProperty(rt_, "__bakeHostEvent");
  if (bakeFn.isObject() && bakeFn.getObject(rt_).isFunction(rt_)) {
    bakeFn.getObject(rt_).getFunction(rt_).call(
        rt_,
        jsi::String::createFromUtf8(rt_, evName),
        jsi::Value(rt_, val));
  }

  guard.drainNow();
}

bool JsiBridge::dispatchStreamChunk(uint32_t stream_id, const uint8_t *bytes, size_t len) {
  jsi::Value fnVal = rt_.global().getProperty(rt_, "__bnStreamChunk");
  if (!fnVal.isObject() || !fnVal.getObject(rt_).isFunction(rt_)) {
    return false;
  }
  jsi::Function u8Ctor = rt_.global().getPropertyAsFunction(rt_, "Uint8Array");
  jsi::Value u8Val = u8Ctor.callAsConstructor(rt_, static_cast<double>(len));
  if (len > 0 && bytes != nullptr) {
    jsi::Object u8Obj = u8Val.getObject(rt_);
    jsi::ArrayBuffer ab = u8Obj.getProperty(rt_, "buffer").getObject(rt_).getArrayBuffer(rt_);
    if (ab.size(rt_) >= len) {
      std::memcpy(ab.data(rt_), bytes, len);
    }
  }
  MicrotaskDrainGuard guard{rt_, env_.closed};
  fnVal.getObject(rt_).getFunction(rt_).call(rt_, jsi::Value(static_cast<double>(stream_id)), u8Val);
  guard.drainNow();
  return true;
}

void JsiBridge::fireTimer(uint32_t id) {
  auto it = timers_.find(id);
  if (it == timers_.end()) return;
  auto fn = it->second.fn;
  bool repeat = it->second.repeat;
  std::vector<jsi::Value> argv;
  argv.reserve(it->second.args.size());
  for (const auto &a : it->second.args) {
    argv.emplace_back(rt_, a);
  }
  if (!repeat) {
    timers_.erase(it);
  }
  MicrotaskDrainGuard guard{rt_, env_.closed};
  if (argv.empty()) {
    fn->call(rt_);
  } else {
    fn->call(rt_, static_cast<const jsi::Value *>(argv.data()), argv.size());
  }
  guard.drainNow();
}

void JsiBridge::fireRaf(uint32_t id, double timestamp_ms) {
  auto it = rafs_.find(id);
  if (it == rafs_.end()) return;
  auto fn = it->second;
  rafs_.erase(it);
  MicrotaskDrainGuard guard{rt_, env_.closed};
  fn->call(rt_, jsi::Value(timestamp_ms));
  guard.drainNow();
}

void JsiBridge::settleFetch(
    uint32_t req_id,
    int status,
    const bake_jsi_value *headers,
    const char *body_utf8,
    const char *error_utf8) {
  auto it = pending_fetches_.find(req_id);
  if (it == pending_fetches_.end()) return;
  auto p = it->second;
  pending_fetches_.erase(it);
  if (error_utf8 && error_utf8[0] != '\0') {
    jsi::Function errCtor = rt_.global().getPropertyAsFunction(rt_, "TypeError");
    jsi::Value errObj = errCtor.callAsConstructor(rt_, jsi::String::createFromUtf8(rt_, error_utf8));
    p.reject->call(rt_, errObj);
  } else {
    jsi::Object res(rt_);
    res.setProperty(rt_, "status", status);
    if (headers && headers->kind == BAKE_JSI_OBJECT) {
      res.setProperty(rt_, "headers", detail::valueToJsi(rt_, headers));
    } else {
      res.setProperty(rt_, "headers", jsi::Object(rt_));
    }
    res.setProperty(rt_, "body", jsi::String::createFromUtf8(rt_, body_utf8 ? body_utf8 : ""));
    p.resolve->call(rt_, std::move(res));
  }
  drainMicrotasks();
}

void JsiBridge::settlePromise(uint32_t req_id, bool ok, const bake_jsi_value *value, const char *error_utf8) {
  auto it = pending_promises_.find(req_id);
  if (it == pending_promises_.end()) return;
  auto p = it->second;
  pending_promises_.erase(it);
  if (ok) {
    p.resolve->call(rt_, detail::valueToJsi(rt_, value));
  } else {
    std::string msg = "error";
    if (error_utf8 && error_utf8[0] != '\0') {
      msg = error_utf8;
    } else if (value && value->kind == BAKE_JSI_STRING && !value->str.empty()) {
      msg = value->str;
    }
    p.reject->call(
        rt_,
        detail::hostError(
            rt_, msg, p.module ? jsi_core::ErrorSource::AsyncModule : jsi_core::ErrorSource::ViewCommand));
  }
  drainMicrotasks();
}

size_t JsiBridge::drainWorkerEvents() {
  if (!worker_manager_) return 0;
  return worker_manager_->drainEvents(rt_);
}

} // namespace bake
