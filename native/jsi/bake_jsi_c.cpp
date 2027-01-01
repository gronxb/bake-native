#include "bake_jsi_c.h"
#include "bake_jsi.h"
#include "bake_jsi_gate.h"

#include <cstdio>
#include <cstring>
#include <exception>
#include <memory>
#include <string>
#include <vector>

#include <hermes/hermes.h>
#include <hermes/Public/RuntimeConfig.h>
#include <jsi/instrumentation.h>

struct bake_jsi_runtime {
  std::unique_ptr<facebook::hermes::HermesRuntime> hermes;
  std::unique_ptr<bake::JsiBridge> bridge;
  bake_jsi_env_c env_c;
  void *doc = nullptr;
  bake::jsi_core::CallGate gate;
  bool refusal_logged = false;
  void (*freed)(void *ctx) = nullptr;
  void *freed_ctx = nullptr;
};

namespace {

void copyErr(const char *msg, char *buf, size_t cap) {
  if (!buf || cap == 0) return;
  if (!msg) {
    buf[0] = '\0';
    return;
  }
  std::strncpy(buf, msg, cap - 1);
  buf[cap - 1] = '\0';
}

// The page is closed and its last JavaScript still runs: what it starts now would need the page later.
bool refused(bake_jsi_runtime *rt) {
  if (!rt->gate.closed()) return false;
  if (!rt->refusal_logged && rt->env_c.console_log) {
    rt->refusal_logged = true;
    rt->env_c.console_log(rt->env_c.ctx, 1,
                          "[BakeNative] The page was closed by code that it still runs. Events no longer reach it, and "
                          "a timer, frame, request, socket, dialog or view command started now does not run.");
  }
  return true;
}

void c_schedule_timeout(void *ctx, uint32_t id, double delay_ms, uint8_t repeat) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.schedule_timeout && !refused(r)) r->env_c.schedule_timeout(r->env_c.ctx, id, delay_ms, repeat);
}
void c_cancel_timeout(void *ctx, uint32_t id) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.cancel_timeout) r->env_c.cancel_timeout(r->env_c.ctx, id);
}
void c_request_raf(void *ctx, uint32_t id) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.request_raf && !refused(r)) r->env_c.request_raf(r->env_c.ctx, id);
}
void c_cancel_raf(void *ctx, uint32_t id) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.cancel_raf) r->env_c.cancel_raf(r->env_c.ctx, id);
}
double c_now_ms(void *ctx) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  return r->env_c.now_ms ? r->env_c.now_ms(r->env_c.ctx) : 0.0;
}
void c_console_log(void *ctx, int level, const char *msg) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.console_log) r->env_c.console_log(r->env_c.ctx, level, msg);
}
// An exception no JS code caught, at error level and worded as Chromium's console words it
// ("Uncaught Error: ..."): the host logs it and can show it, where it was dropped before.
void reportUncaught(bake_jsi_runtime *rt, const char *what) {
  if (!rt->env_c.console_log) return;
  std::string msg = "Uncaught ";
  msg += (what && what[0]) ? what : "exception";
  rt->env_c.console_log(rt->env_c.ctx, 2, msg.c_str());
}

// The one place that frees a runtime: outside every call into it.
void freeRuntime(bake_jsi_runtime *rt) {
  // #715 ends the page here: the app's cleanups, then the promise callbacks that still wait. The gate is closed, so
  // nothing that code calls can free the runtime again, and the app's modules still answer.
  void (*freed)(void *) = rt->freed;
  void *freed_ctx = rt->freed_ctx;
  // Every owner frees the document after the runtime, also when this free waited for a call to return.
  bake_jsi_core_end_trim(rt->doc);
  rt->bridge.reset();
  rt->hermes.reset();
  delete rt;
  if (freed) freed(freed_ctx);
}

// One call of the host into the runtime. Every C function below that runs or can run JavaScript is inside one, also
// when an exception ends it.
class Call {
public:
  explicit Call(bake_jsi_runtime *rt) : rt_(rt && rt->bridge && rt->gate.enter() ? rt : nullptr) {
    // Outside a call the page is simply gone: nobody waits for an answer.
    if (!rt_ && rt && rt->gate.inCall()) refused(rt);
#ifdef BAKE_JSI_CHECKS
    if (rt_) bake_jsi_core_check_entry(rt_->doc);
#endif
  }
  ~Call() {
    if (rt_ && rt_->gate.leave()) freeRuntime(rt_);
  }
  Call(const Call &) = delete;
  Call &operator=(const Call &) = delete;
  explicit operator bool() const { return rt_ != nullptr; }

private:
  bake_jsi_runtime *rt_;
};

// A microtask that always queues another one that throws would hold the app here for ever. After this many errors the rest
// waits for the next call.
constexpr int kMaxMicrotaskErrors = 100;

// The microtask checkpoint of HTML, after a call that returned and after one that threw. A call inside another one (a
// module or a view that sends an event while a listener runs) leaves the microtasks to the outer one, which has not ended.
void runMicrotasks(bake_jsi_runtime *rt) {
  for (int errors = 0; errors < kMaxMicrotaskErrors && rt->gate.runsMicrotasks(); ++errors) {
    // Hermes stops at a microtask that throws, and has taken it out.
    try {
      rt->hermes->drainMicrotasks();
      return;
    } catch (const std::exception &e) {
      reportUncaught(rt, e.what());
    } catch (...) {
      reportUncaught(rt, nullptr);
    }
  }
}

// Runs JavaScript inside a Call, then the microtasks. Every exception goes to the host's console.
template <class Fn>
void runScript(bake_jsi_runtime *rt, Fn call) {
  try {
    call(*rt->bridge);
  } catch (const std::exception &e) {
    reportUncaught(rt, e.what());
  } catch (...) {
    reportUncaught(rt, nullptr);
  }
  runMicrotasks(rt);
}

// False means entry was refused.
template <class Fn>
bool withBridge(bake_jsi_runtime *rt, Fn call) {
  Call entered(rt);
  if (!entered) return false;
  runScript(rt, call);
  return true;
}

void c_on_commit(void *ctx, const bake_commit_stats &stats) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.on_commit && !r->gate.closed()) r->env_c.on_commit(r->env_c.ctx, stats);
}
void c_root_window_origin(void *ctx, float *out_x, float *out_y) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.root_window_origin) r->env_c.root_window_origin(r->env_c.ctx, out_x, out_y);
}
void c_fetch_start(void *ctx, uint32_t req_id, const char *url, const char *method,
                   const bake_jsi_value *headers, const char *body) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.fetch_start && !refused(r)) r->env_c.fetch_start(r->env_c.ctx, req_id, url, method, headers, body);
}
void c_fetch_cancel(void *ctx, uint32_t req_id) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.fetch_cancel) r->env_c.fetch_cancel(r->env_c.ctx, req_id);
}
int c_invoke_module(void *ctx, uint32_t req_id, const char *mod, const char *meth,
                    const bake_jsi_value *args, bake_jsi_value *out_sync, std::string *out_err) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (!r->env_c.invoke_module) {
    *out_err = "invoke_module callback not set";
    return -1;
  }
  if (r->gate.closed() && bake::jsi_core::startsSomethingForThePage(mod) && refused(r)) return 1;
  bake_jsi_value *out_ptr = nullptr;
  char err_buf[1024] = {0};
  int rc = r->env_c.invoke_module(
      r->env_c.ctx, req_id, mod, meth, args, &out_ptr, err_buf, sizeof(err_buf));
  if (rc < 0) {
    delete out_ptr;
    *out_err = err_buf[0] ? std::string(err_buf) : "native module error";
    return -1;
  }
  if (rc == 1) {
    if (out_ptr) {
      *out_sync = std::move(*out_ptr);
      delete out_ptr;
    } else {
      *out_sync = bake_jsi_value{};
    }
  } else {
    delete out_ptr;
  }
  return rc;
}
int c_invoke_view_command(void *ctx, uint32_t req_id, double node_key, const char *view_name,
                          const char *cmd_name, const bake_jsi_value *args,
                          bake_jsi_value *out_sync, std::string *out_err) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (!r->env_c.invoke_view_command) {
    *out_err = "invoke_view_command callback not set";
    return -1;
  }
  if (refused(r)) return 1;
  bake_jsi_value *out_ptr = nullptr;
  char err_buf[1024] = {0};
  int rc = r->env_c.invoke_view_command(
      r->env_c.ctx, req_id, node_key, view_name, cmd_name, args,
      &out_ptr, err_buf, sizeof(err_buf));
  if (rc < 0) {
    delete out_ptr;
    *out_err = err_buf[0] ? std::string(err_buf) : "native view command error";
    return -1;
  }
  if (rc == 1) {
    if (out_ptr) {
      *out_sync = std::move(*out_ptr);
      delete out_ptr;
    } else {
      *out_sync = bake_jsi_value{};
    }
  } else {
    delete out_ptr;
  }
  return rc;
}
void c_set_screen_group(void *ctx, const char *group) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.set_screen_group && !r->gate.closed()) r->env_c.set_screen_group(r->env_c.ctx, group);
}

void c_save_locale(void *ctx, const char *tag) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.save_locale && !r->gate.closed()) r->env_c.save_locale(r->env_c.ctx, tag);
}

class CallbackBuffer final : public facebook::jsi::Buffer {
public:
  CallbackBuffer(const uint8_t *ptr, size_t len,
                 void (*release)(void *, const uint8_t *, size_t), void *release_ctx)
      : ptr_(ptr), len_(len), release_(release), release_ctx_(release_ctx) {}
  ~CallbackBuffer() override {
    if (release_) release_(release_ctx_, ptr_, len_);
  }
  size_t size() const override { return len_; }
  const uint8_t *data() const override { return ptr_; }

private:
  const uint8_t *ptr_;
  size_t len_;
  void (*release_)(void *, const uint8_t *, size_t);
  void *release_ctx_;
};

class CopiedBuffer final : public facebook::jsi::Buffer {
public:
  CopiedBuffer(const uint8_t *ptr, size_t len) : data_(ptr, ptr + len) {}
  size_t size() const override { return data_.size(); }
  const uint8_t *data() const override { return data_.data(); }

private:
  std::vector<uint8_t> data_;
};

int c_load_chunk(void *ctx, const char *chunk_id,
                 std::shared_ptr<const facebook::jsi::Buffer> *out_buf,
                 std::string *out_err) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (!r->env_c.load_chunk) {
    *out_err = "load_chunk callback not set";
    return -1;
  }
  const uint8_t *ptr = nullptr;
  size_t len = 0;
  void (*release)(void *, const uint8_t *, size_t) = nullptr;
  void *release_ctx = nullptr;
  char err_buf[1024] = {0};
  int rc = r->env_c.load_chunk(
      r->env_c.ctx, chunk_id, &ptr, &len, &release, &release_ctx, err_buf, sizeof(err_buf));
  if (rc <= 0 || !ptr || len == 0) {
    if (release && ptr) release(release_ctx, ptr, len);
    *out_err = err_buf[0] ? std::string(err_buf) : "failed to load lazy chunk";
    return -1;
  }
  if (release) {
    *out_buf = std::make_shared<CallbackBuffer>(ptr, len, release, release_ctx);
  } else {
    *out_buf = std::make_shared<CopiedBuffer>(ptr, len);
  }
  return 1;
}

void c_wake_main(void *ctx) {
  auto *r = static_cast<bake_jsi_runtime *>(ctx);
  if (r->env_c.wake_main) {
    r->env_c.wake_main(r->env_c.wake_ctx ? r->env_c.wake_ctx : r->env_c.ctx);
  }
}

} // namespace

extern "C" {

bake_jsi_value_kind bake_jsi_value_get_kind(const bake_jsi_value *v) {
  return v ? v->kind : BAKE_JSI_UNDEFINED;
}

uint8_t bake_jsi_value_get_bool(const bake_jsi_value *v) {
  return (v && v->kind == BAKE_JSI_BOOL && v->boolean) ? 1 : 0;
}

double bake_jsi_value_get_number(const bake_jsi_value *v) {
  return (v && v->kind == BAKE_JSI_NUMBER) ? v->number : 0.0;
}

const char *bake_jsi_value_get_string(const bake_jsi_value *v, size_t *out_len) {
  if (!v || v->kind != BAKE_JSI_STRING) {
    if (out_len) *out_len = 0;
    return "";
  }
  if (out_len) *out_len = v->str.size();
  return v->str.c_str();
}

const uint8_t *bake_jsi_value_get_bytes(const bake_jsi_value *v, size_t *out_len) {
  if (!v || v->kind != BAKE_JSI_BYTES) {
    if (out_len) *out_len = 0;
    return nullptr;
  }
  if (out_len) *out_len = v->bytes.size();
  return v->bytes.data();
}

size_t bake_jsi_value_count(const bake_jsi_value *v) {
  return v ? v->items.size() : 0;
}

const bake_jsi_value *bake_jsi_value_item(const bake_jsi_value *v, size_t index) {
  return (v && index < v->items.size()) ? &v->items[index] : nullptr;
}

const char *bake_jsi_value_key(const bake_jsi_value *v, size_t index, size_t *out_len) {
  if (!v || index >= v->keys.size()) {
    if (out_len) *out_len = 0;
    return "";
  }
  if (out_len) *out_len = v->keys[index].size();
  return v->keys[index].c_str();
}

bake_jsi_value *bake_jsi_value_new_undefined(void) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_UNDEFINED;
  return v;
}

bake_jsi_value *bake_jsi_value_new_null(void) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_NULL;
  return v;
}

bake_jsi_value *bake_jsi_value_new_bool(uint8_t b) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_BOOL;
  v->boolean = b ? 1 : 0;
  return v;
}

bake_jsi_value *bake_jsi_value_new_number(double n) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_NUMBER;
  v->number = n;
  return v;
}

bake_jsi_value *bake_jsi_value_new_string(const char *utf8, size_t len) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_STRING;
  if (utf8 && len > 0) {
    v->str.assign(utf8, len);
  }
  return v;
}

bake_jsi_value *bake_jsi_value_new_bytes(const uint8_t *bytes, size_t len) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_BYTES;
  if (bytes && len > 0) {
    v->bytes.assign(bytes, bytes + len);
  }
  return v;
}

bake_jsi_value *bake_jsi_value_new_array(size_t reserve) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_ARRAY;
  if (reserve > 0) v->items.reserve(reserve);
  return v;
}

bake_jsi_value *bake_jsi_value_new_object(size_t reserve) {
  auto *v = new bake_jsi_value();
  v->kind = BAKE_JSI_OBJECT;
  if (reserve > 0) {
    v->keys.reserve(reserve);
    v->items.reserve(reserve);
  }
  return v;
}

void bake_jsi_value_array_push(bake_jsi_value *arr, bake_jsi_value *item) {
  if (!arr || arr->kind != BAKE_JSI_ARRAY) {
    delete item;
    return;
  }
  if (item) {
    arr->items.push_back(std::move(*item));
    delete item;
  } else {
    bake_jsi_value u;
    u.kind = BAKE_JSI_UNDEFINED;
    arr->items.push_back(std::move(u));
  }
}

void bake_jsi_value_object_set(bake_jsi_value *obj, const char *key, size_t key_len, bake_jsi_value *val) {
  if (!obj || obj->kind != BAKE_JSI_OBJECT) {
    delete val;
    return;
  }
  obj->keys.emplace_back(key ? key : "", key ? key_len : 0);
  if (val) {
    obj->items.push_back(std::move(*val));
    delete val;
  } else {
    bake_jsi_value u;
    u.kind = BAKE_JSI_UNDEFINED;
    obj->items.push_back(std::move(u));
  }
}

void bake_jsi_value_free(bake_jsi_value *v) {
  delete v;
}

bake_jsi_runtime *bake_jsi_runtime_new_with_ops(JsiDocHandle doc, const bake_jsi_env_c *env,
                                                float viewport_w, float viewport_h, float dpr) {
  if (!doc.ctx || !doc.ops) return nullptr;
  try {
    auto rt = std::make_unique<bake_jsi_runtime>();
    if (env) rt->env_c = *env;
    rt->doc = doc.ctx;
    auto cfg = hermes::vm::RuntimeConfig::Builder().withMicrotaskQueue(true).build();
    rt->hermes = facebook::hermes::makeHermesRuntime(cfg);

    bake::JsiEnv jsi_env{};
    jsi_env.ctx = rt.get();
    jsi_env.schedule_timeout = c_schedule_timeout;
    jsi_env.cancel_timeout = c_cancel_timeout;
    jsi_env.request_raf = c_request_raf;
    jsi_env.cancel_raf = c_cancel_raf;
    jsi_env.now_ms = rt->env_c.now_ms ? c_now_ms : nullptr;
    jsi_env.console_log = c_console_log;
    jsi_env.on_commit = c_on_commit;
    jsi_env.fetch_start = rt->env_c.fetch_start ? c_fetch_start : nullptr;
    jsi_env.fetch_cancel = rt->env_c.fetch_cancel ? c_fetch_cancel : nullptr;
    jsi_env.invoke_module = rt->env_c.invoke_module ? c_invoke_module : nullptr;
    jsi_env.invoke_view_command = rt->env_c.invoke_view_command ? c_invoke_view_command : nullptr;
    jsi_env.set_screen_group = rt->env_c.set_screen_group ? c_set_screen_group : nullptr;
    jsi_env.save_locale = rt->env_c.save_locale ? c_save_locale : nullptr;
    jsi_env.platform_os = rt->env_c.platform_os ? rt->env_c.platform_os : "macos";
    jsi_env.load_chunk = rt->env_c.load_chunk ? c_load_chunk : nullptr;
    jsi_env.wake_main = rt->env_c.wake_main ? c_wake_main : nullptr;
    jsi_env.root_window_origin = rt->env_c.root_window_origin ? c_root_window_origin : nullptr;

    jsi_env.closed = &rt->gate.closed();

    rt->bridge = std::make_unique<bake::JsiBridge>(*rt->hermes, doc, jsi_env);
    bake_jsi_core_init_viewport(doc.ctx, viewport_w, viewport_h);
    rt->bridge->install(viewport_w, viewport_h, dpr);
    return rt.release();
  } catch (const std::exception &e) {
    std::fprintf(stderr, "Hermes initialization failed: %s\n", e.what());
  } catch (...) {
    std::fputs("Hermes initialization failed\n", stderr);
  }
  return nullptr;
}

void bake_jsi_runtime_close(bake_jsi_runtime *rt) {
  if (rt) rt->gate.close();
}

void bake_jsi_runtime_free_then(bake_jsi_runtime *rt, void (*freed)(void *ctx), void *ctx) {
  if (!rt) {
    if (freed) freed(ctx);
    return;
  }
  rt->freed = freed;
  rt->freed_ctx = ctx;
  if (rt->gate.wantFree()) freeRuntime(rt);
}

void bake_jsi_runtime_free(bake_jsi_runtime *rt) {
  bake_jsi_runtime_free_then(rt, nullptr, nullptr);
}

void bake_jsi_update_viewport(bake_jsi_runtime *rt, float w, float h, float dpr) {
  if (Call entered(rt); entered) rt->bridge->updateViewport(w, h, dpr);
}

void bake_jsi_set_font_scale(bake_jsi_runtime *rt, float font_scale) {
  if (Call entered(rt); entered) rt->bridge->setFontScale(font_scale);
}

void bake_jsi_set_locale(bake_jsi_runtime *rt, const bake_app_locale *locale,
                         const char *host_property, uint8_t can_save) {
  if (Call entered(rt); entered && locale) rt->bridge->setLocale(*locale, host_property, can_save != 0);
}

void bake_jsi_set_screen(bake_jsi_runtime *rt, const char *screen) {
  if (Call entered(rt); entered) rt->bridge->setScreen(screen);
}

void bake_jsi_set_screen_group(bake_jsi_runtime *rt, const char *group) {
  if (Call entered(rt); entered) rt->bridge->setScreenGroup(group);
}

void bake_jsi_set_screen_params(bake_jsi_runtime *rt, const bake_jsi_value *params) {
  if (Call entered(rt); entered) rt->bridge->setScreenParams(params);
}

void bake_jsi_set_global(bake_jsi_runtime *rt, const char *name, const bake_jsi_value *value) {
  if (!name) return;
  withBridge(rt, [&](auto &bridge) { bridge.setGlobal(name, value); });
}

// Private Rust binding for Android startup. Report directly, before any fixed-size error buffer.
#if defined(__GNUC__)
__attribute__((visibility("hidden")))
#endif
bool bake_jsi_run_android_bundle(bake_jsi_runtime *rt, const uint8_t *bytes, size_t len) {
  return withBridge(rt, [&](auto &bridge) { bridge.evalBundle(bytes, len, "app.hbc"); });
}

int bake_jsi_eval_bundle(bake_jsi_runtime *rt, const uint8_t *bytes, size_t len,
                       const char *source_url, char *err_buf, size_t err_cap) {
  Call entered(rt);
  if (!entered || !bytes) return 1;
  int code = 0;
  try {
    rt->bridge->evalBundle(bytes, len, source_url ? source_url : "app.hbc");
    // The first error of a microtask is the answer too, when the bundle itself has none.
    if (rt->gate.runsMicrotasks()) rt->hermes->drainMicrotasks();
  } catch (const std::exception &e) {
    copyErr(e.what(), err_buf, err_cap);
    code = 2;
  } catch (...) {
    copyErr("unknown C++ exception during evalBundle", err_buf, err_cap);
    code = 3;
  }
  if (code != 0) runMicrotasks(rt);
  return code;
}

int bake_jsi_dispatch_event(bake_jsi_runtime *rt, bake_node *node, const char *type,
                          double payload, const bake_jsi_value *extra) {
  Call entered(rt);
  if (!entered || !type) return 0;
  if (type[0] == 'p' && std::strcmp(type, "press") == 0 && !bake_node_takes_click(node)) return 0;
  // The host reports after its commit. What a media query listener waits for comes first, as in a browser.
  if (!node && std::strcmp(type, "layout") == 0 && bake_jsi_core_take_media_report(rt->doc)) {
    runScript(rt, [](auto &bridge) { bridge.dispatchHostEvent("__bakeMedia", nullptr); });
    // A listener can have closed the page.
    if (rt->gate.closed()) return 0;
  }
  int flags = 0;
  runScript(rt, [&](auto &bridge) { flags = bridge.dispatchEvent(node, type, payload, extra); });
  return flags;
}

int bake_jsi_dispatch_key_event(bake_jsi_runtime *rt, bake_node *node, const bake_jsi_key_event *event) {
  if (!event || !event->key || !event->code) return 0;
  int flags = 0;
  withBridge(rt, [&](auto &bridge) {
    flags = bridge.dispatchEvent(node, event->down ? "keydown" : "keyup", event->key_code, nullptr, event);
  });
  return flags;
}

void bake_jsi_dispatch_host_event(bake_jsi_runtime *rt, const char *name, const bake_jsi_value *payload) {
  withBridge(rt, [&](auto &bridge) { bridge.dispatchHostEvent(name, payload); });
}

int bake_jsi_dispatch_stream_chunk(bake_jsi_runtime *rt, uint32_t stream_id, const uint8_t *bytes, size_t len) {
  Call entered(rt);
  if (!entered) return 0;
  int handled = 0;
  runScript(rt, [&](auto &bridge) { handled = bridge.dispatchStreamChunk(stream_id, bytes, len) ? 1 : 0; });
  return handled;
}

void bake_jsi_fire_timer(bake_jsi_runtime *rt, uint32_t id) {
  withBridge(rt, [&](auto &bridge) { bridge.fireTimer(id); });
}

void bake_jsi_fire_raf(bake_jsi_runtime *rt, uint32_t id, double timestamp_ms) {
  withBridge(rt, [&](auto &bridge) { bridge.fireRaf(id, timestamp_ms); });
}

void bake_jsi_settle_fetch(bake_jsi_runtime *rt, uint32_t req_id, int status,
                         const bake_jsi_value *headers, const char *body_utf8, const char *error_utf8) {
  withBridge(rt, [&](auto &bridge) { bridge.settleFetch(req_id, status, headers, body_utf8, error_utf8); });
}

void bake_jsi_settle_promise(bake_jsi_runtime *rt, uint32_t req_id, uint8_t ok,
                             const bake_jsi_value *value, const char *error_utf8) {
  withBridge(rt, [&](auto &bridge) { bridge.settlePromise(req_id, ok != 0, value, error_utf8); });
}

size_t bake_jsi_drain_worker_events(bake_jsi_runtime *rt) {
  Call entered(rt);
  if (!entered) return 0;
  size_t processed = 0;
  runScript(rt, [&](auto &bridge) { processed = bridge.drainWorkerEvents(); });
  return processed;
}

double bake_jsi_take_global_number(bake_jsi_runtime *rt, const char *name, double fallback) {
  Call entered(rt);
  if (!entered || !name) return fallback;
  try {
    facebook::jsi::Runtime &js = *rt->hermes;
    facebook::jsi::Object global = js.global();
    facebook::jsi::Value value = global.getProperty(js, name);
    if (!value.isNumber()) return fallback;
    global.setProperty(js, name, facebook::jsi::Value::undefined());
    return value.getNumber();
  } catch (...) {
    return fallback;
  }
}

void bake_jsi_collect_garbage(bake_jsi_runtime *rt) {
  Call entered(rt);
  if (!entered) return;
  rt->hermes->instrumentation().collectGarbage("bake_jsi_collect_garbage");
}

uint8_t bake_jsi_trim_memory(bake_jsi_runtime *rt, uint8_t screen) {
  Call entered(rt);
  if (!entered) return 1;
  const uint8_t due = bake_jsi_core_begin_trim(rt->doc, screen, rt->env_c.wake_main ? c_wake_main : nullptr, rt);
  if (due == 2) rt->hermes->instrumentation().collectGarbage("bake_jsi_trim_memory");
  return due != 0 ? 1 : 0;
}

void bake_jsi_get_finalizer_stats(const bake_jsi_runtime *rt, bake_jsi_finalizer_stats *out) {
  if (!rt || !rt->bridge || !out) return;
  auto s = rt->bridge->finalizerStats();
  out->main_thread_hash = s->main_thread_hash;
  out->total_finalized = s->total_finalized.load();
  out->same_thread_finalized = s->same_thread_finalized.load();
  out->other_thread_finalized = s->other_thread_finalized.load();
  out->last_finalizer_thread_hash = s->last_finalizer_thread_hash.load();
}

uint32_t bake_jsi_bytecode_version(void) {
  auto *api = facebook::jsi::castInterface<facebook::hermes::IHermesRootAPI>(
      facebook::hermes::makeHermesRootAPI());
  return api ? api->getBytecodeVersion() : 0;
}

} // extern "C"
