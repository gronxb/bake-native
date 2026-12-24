#include "bake_jsi.h"
#include "bake_jsi_core.h"
#include "bake_jsi_internal.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bake {

namespace jsi = facebook::jsi;

JsiBridge::JsiBridge(jsi::Runtime &rt, JsiDocHandle doc, JsiEnv env)
    : rt_(rt), doc_(doc), env_(env), finalizer_stats_(std::make_shared<JsiFinalizerStats>()) {
  finalizer_stats_->main_thread_hash = detail::currentThreadHash();
}

JsiBridge::~JsiBridge() {
  worker_manager_.reset();
  timers_.clear();
  rafs_.clear();
  pending_fetches_.clear();
  pending_promises_.clear();
  baked_nodes_.clear();
  baked_key_to_idx_.clear();
  root_handle_.reset();
}

void JsiBridge::ensureBakedIndex() {
  if (baked_index_built_ || hydration_taken_) return;
  baked_index_built_ = true;
  baked_nodes_.clear();
  baked_key_to_idx_.clear();
  bake_node *root = bake_jsi_core_root(doc_.ctx);
  if (!root) return;
  // Walk baked tree in exact `.baked` row (DFS pre-order) order so indices match baked row indices 1:1.
  std::vector<bake_node *> stack;
  auto pushChildren = [&stack](bake_node *parent) {
    const size_t start = stack.size();
    for (auto *c = bake_node_first_child(parent); c; c = bake_node_next_sibling(c)) {
      stack.push_back(c);
    }
    std::reverse(stack.begin() + start, stack.end());
  };
  pushChildren(root);
  while (!stack.empty()) {
    bake_node *cur = stack.back();
    stack.pop_back();
    uint32_t idx = static_cast<uint32_t>(baked_nodes_.size());
    bake_node_retain(cur);
    baked_nodes_.push_back(std::unique_ptr<bake_node, ReleaseNode>(cur));
    baked_key_to_idx_[node_event_key(cur)] = idx;
    pushChildren(cur);
  }
}

jsi::Object JsiBridge::makeNodeHandle(bake_node *node, bool is_root) {
  jsi::Object handle(rt_);
  handle.setNativeState(rt_, std::make_shared<detail::BakeNodeState>(node, is_root, finalizer_stats_));
  return handle;
}

jsi::Object JsiBridge::retainNodeHandle(bake_node *node) {
  auto state = std::make_shared<detail::BakeNodeState>(node, false, finalizer_stats_);
  bake_node_retain(node);
  jsi::Object handle(rt_);
  handle.setNativeState(rt_, std::move(state));
  return handle;
}

jsi::Object JsiBridge::getOrCreateRootHandle() {
  if (!root_handle_) {
    bake_node *root = bake_jsi_core_root(doc_.ctx);
    root_handle_ = std::make_unique<jsi::Object>(makeNodeHandle(root, true));
  }
  return jsi::Value(rt_, *root_handle_).getObject(rt_);
}

jsi::Object JsiBridge::buildHydrationSubtree(bake_node *node) {
  jsi::Object entry(rt_);
  entry.setProperty(rt_, "h", retainNodeHandle(node));
  uint32_t kind = bake_node_kind(node);
  entry.setProperty(rt_, "kind", static_cast<double>(kind));
  uint32_t custom_type = (kind == 12 /* Tag::Custom */) ? bake_node_custom_type(node) : 0;
  entry.setProperty(rt_, "customType", static_cast<double>(custom_type));
  size_t text_len = 0;
  const char *text_ptr = bake_node_get_text(node, &text_len);
  if (text_ptr != nullptr && text_len > 0) {
    entry.setProperty(
        rt_,
        "text",
        jsi::String::createFromUtf8(rt_, reinterpret_cast<const uint8_t *>(text_ptr), text_len));
  }

  std::vector<bake_node *> kids;
  for (bake_node *c = bake_node_first_child(node); c != nullptr; c = bake_node_next_sibling(c)) {
    kids.push_back(c);
  }
  jsi::Array arr(rt_, kids.size());
  for (size_t i = 0; i < kids.size(); ++i) {
    arr.setValueAtIndex(rt_, i, buildHydrationSubtree(kids[i]));
  }
  entry.setProperty(rt_, "children", std::move(arr));
  return entry;
}

void JsiBridge::updateViewport(float viewport_w, float viewport_h, float dpr) {
  jsi::Object vp(rt_);
  vp.setProperty(rt_, "width", static_cast<double>(viewport_w));
  vp.setProperty(rt_, "height", static_cast<double>(viewport_h));
  vp.setProperty(rt_, "scale", static_cast<double>(dpr));
  float font_scale = bake_jsi_core_font_scale(doc_.ctx);
  vp.setProperty(rt_, "fontScale", static_cast<double>(font_scale));
  rt_.global().setProperty(rt_, "__bnViewport", std::move(vp));
}

void JsiBridge::setFontScale(float font_scale) {
  jsi::Value existing = rt_.global().getProperty(rt_, "__bnViewport");
  if (existing.isObject()) {
    jsi::Object vp = existing.asObject(rt_);
    vp.setProperty(rt_, "fontScale", static_cast<double>(font_scale));
  }
}

// `__bakeAppLocale` is what `locale()`, `dir()` and `setLocale()` of @bake-native/core read.
// `__bnIntlLocale` is apart from it: `Intl` without a language follows the system (bake_intl.h).
void JsiBridge::setLocale(const bake_app_locale &locale, const char *host_property, bool can_save) {
  auto text = [this](const char *value) { return jsi::String::createFromUtf8(rt_, value); };
  jsi::Object global = rt_.global();
  jsi::Object app(rt_);
  app.setProperty(rt_, "tag", text(locale.tag));
  app.setProperty(rt_, "dir", text(locale.dir));
  if (host_property && host_property[0]) app.setProperty(rt_, "host", text(host_property));
  if (locale.host_unmatched[0]) app.setProperty(rt_, "warning", text(locale.host_unmatched));
  global.setProperty(rt_, "__bakeAppLocale", app);
  global.setProperty(rt_, "__bnIntlLocale", text(locale.intl));
  if (!can_save || !env_.save_locale) return;
  global.setProperty(
      rt_,
      "__bakeSetLocale",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "__bakeSetLocale"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string tag;
            if (count >= 1 && args[0].isString()) tag = args[0].getString(rt).utf8(rt);
            env_.save_locale(env_.ctx, tag.c_str());
            return jsi::Value::undefined();
          }));
}

void JsiBridge::setScreen(const char *screen) {
  if (screen && screen[0] != '\0') {
    rt_.global().setProperty(rt_, "__bnScreen", jsi::String::createFromUtf8(rt_, screen));
  } else {
    rt_.global().setProperty(rt_, "__bnScreen", jsi::Value::undefined());
  }
}

void JsiBridge::setScreenGroup(const char *group) {
  if (group && group[0] != '\0') {
    rt_.global().setProperty(rt_, "__bnScreenGroup", jsi::String::createFromUtf8(rt_, group));
  } else {
    rt_.global().setProperty(rt_, "__bnScreenGroup", jsi::Value::undefined());
  }
}

void JsiBridge::setScreenParams(const bake_jsi_value *params) {
  if (!params || params->kind != BAKE_JSI_OBJECT) {
    rt_.global().setProperty(rt_, "__bnScreenParams", jsi::Value::undefined());
    return;
  }
  rt_.global().setProperty(rt_, "__bnScreenParams", detail::valueToJsi(rt_, params));
}

void JsiBridge::setGlobal(const char *name, const bake_jsi_value *value) {
  if (!name || name[0] == '\0') return;
  rt_.global().setProperty(rt_, name, detail::valueToJsi(rt_, value));
}

void JsiBridge::install(float viewport_w, float viewport_h, float dpr) {
  jsi::Object global = rt_.global();

  detail::installIntl(rt_);

  updateViewport(viewport_w, viewport_h, dpr);
  global.setProperty(
      rt_,
      "__bnPlatform",
      jsi::String::createFromUtf8(rt_, env_.platform_os ? env_.platform_os : "macos"));

  if (env_.set_screen_group) {
    global.setProperty(
        rt_,
        "__bnSetScreenGroup",
        jsi::Function::createFromHostFunction(
            rt_,
            jsi::PropNameID::forAscii(rt_, "__bnSetScreenGroup"),
            1,
            [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
              std::string grp;
              if (count >= 1 && args[0].isString()) {
                grp = args[0].getString(rt).utf8(rt);
              }
              env_.set_screen_group(env_.ctx, grp.c_str());
              return jsi::Value::undefined();
            }));
  }

  // Install global __bn primitive layer
  jsi::Object bnObj(rt_);

  bnObj.setProperty(
      rt_,
      "root",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "root"),
          0,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            return getOrCreateRootHandle();
          }));

  bnObj.setProperty(
      rt_,
      "create",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "create"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) {
              throw jsi::JSError(rt, "__bn.create(kind): expected numeric kind");
            }
            double kind = args[0].getNumber();
            bake_node *node = kind >= 0 && kind <= UINT8_MAX
                ? bake_jsi_core_create(doc_.ctx, static_cast<uint8_t>(kind)) : nullptr;
            if (!node) {
              throw jsi::JSError(rt, "__bn.create: invalid kind");
            }
            return makeNodeHandle(node, false);
          }));

  bnObj.setProperty(
      rt_,
      "createCustom",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "createCustom"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) {
              throw jsi::JSError(rt, "__bn.createCustom(typeId): expected numeric typeId");
            }
            uint32_t tid = static_cast<uint32_t>(args[0].getNumber());
            bake_node *node = bake_jsi_core_create_custom(doc_.ctx, tid);
            if (!node) {
              throw jsi::JSError(rt, "__bn.createCustom: failed");
            }
            return makeNodeHandle(node, false);
          }));

  bnObj.setProperty(
      rt_,
      "registerCustomView",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "registerCustomView"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) return jsi::Value(0);
            std::string name = args[0].getString(rt).utf8(rt);
            uint32_t id = bake_jsi_core_register_custom(doc_.ctx, detail::utf8Bytes(name), name.size());
            return jsi::Value(static_cast<double>(id));
          }));

  bnObj.setProperty(
      rt_,
      "hasBakedTree",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "hasBakedTree"),
          0,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            if (hydration_taken_) return jsi::Value(false);
            bake_node *root = bake_jsi_core_root(doc_.ctx);
            return jsi::Value(root != nullptr && bake_node_first_child(root) != nullptr);
          }));

  bnObj.setProperty(
      rt_,
      "bakedNodeIndex",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "bakedNodeIndex"),
          1,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (hydration_taken_ || count < 1 || !args[0].isNumber()) return jsi::Value(-1);
            ensureBakedIndex();
            auto it = baked_key_to_idx_.find(args[0].getNumber());
            if (it == baked_key_to_idx_.end()) return jsi::Value(-1);
            return jsi::Value(static_cast<double>(it->second));
          }));

  bnObj.setProperty(
      rt_,
      "bakedNode",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "bakedNode"),
          1,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (hydration_taken_ || count < 1 || !args[0].isNumber()) return jsi::Value::null();
            ensureBakedIndex();
            double raw = args[0].getNumber();
            if (!(raw >= 0 && raw < baked_nodes_.size() && std::trunc(raw) == raw))
              return jsi::Value::null();
            // The JS state can outlive the index, including through bindTranslation.
            return retainNodeHandle(baked_nodes_[static_cast<size_t>(raw)].get());
          }));

  bnObj.setProperty(
      rt_,
      "takeHydrationTree",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "takeHydrationTree"),
          0,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            if (hydration_taken_) return jsi::Value::null();
            hydration_taken_ = true;
            baked_nodes_.clear();
            baked_key_to_idx_.clear();
            bake_node *root = bake_jsi_core_root(doc_.ctx);
            bake_node *first = bake_node_first_child(root);
            if (first == nullptr) return jsi::Value::null();

            std::vector<bake_node *> top_kids;
            for (bake_node *c = first; c != nullptr; c = bake_node_next_sibling(c)) {
              top_kids.push_back(c);
            }
            jsi::Array arr(rt, top_kids.size());
            for (size_t i = 0; i < top_kids.size(); ++i) {
              arr.setValueAtIndex(rt, i, buildHydrationSubtree(top_kids[i]));
            }
            jsi::Object out(rt);
            out.setProperty(rt, "root", getOrCreateRootHandle());
            out.setProperty(rt, "children", std::move(arr));
            return out;
          }));

  bnObj.setProperty(
      rt_,
      "evalChunk",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "evalChunk"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) {
              throw jsi::JSError(rt, "__bn.evalChunk(chunkId): expected string chunkId");
            }
            std::string chunk_id = args[0].getString(rt).utf8(rt);
            if (!jsi_core::isValidChunkId(chunk_id)) {
              throw jsi::JSError(rt, "__bn.evalChunk: invalid chunkId '" + chunk_id + "'");
            }
            if (evaluated_chunks_.count(chunk_id) > 0) {
              return jsi::Value(true);
            }
            if (!env_.load_chunk) {
              throw jsi::JSError(rt, "__bn.evalChunk: host does not support lazy chunk loading");
            }
            std::shared_ptr<const jsi::Buffer> buf;
            std::string err;
            int rc = env_.load_chunk(env_.ctx, chunk_id.c_str(), &buf, &err);
            if (rc <= 0 || !buf) {
              throw jsi::JSError(rt, "__bn.evalChunk('" + chunk_id + "'): " +
                                         (err.empty() ? "chunk not found" : err));
            }
            evaluated_chunks_.insert(chunk_id);
            try {
              rt.evaluateJavaScript(buf, chunk_id);
            } catch (...) {
              evaluated_chunks_.erase(chunk_id);
              throw;
            }
            return jsi::Value(true);
          }));

  detail::installDomBindings(
      rt_, bnObj, detail::DomBindingsContext{doc_, env_.ctx, env_.on_commit, env_.root_window_origin});

  detail::HostBridgeContext host_ctx;
  host_ctx.env = env_;
  host_ctx.request_ids = &jsi_core::sharedRequestIdSequence();
  host_ctx.register_promise = [this](uint32_t req_id, std::shared_ptr<jsi::Function> resolve,
                                     std::shared_ptr<jsi::Function> reject, bool is_module) {
    pending_promises_[req_id] = PendingPromise{std::move(resolve), std::move(reject), is_module};
  };
  host_ctx.register_fetch = [this](uint32_t req_id, std::shared_ptr<jsi::Function> resolve,
                                   std::shared_ptr<jsi::Function> reject) {
    pending_fetches_[req_id] = PendingPromise{std::move(resolve), std::move(reject), false};
  };
  host_ctx.erase_fetch = [this](uint32_t req_id) { pending_fetches_.erase(req_id); };
  detail::installHostBridgeBindings(rt_, bnObj, std::move(host_ctx));

  detail::installUrlBindings(rt_, bnObj);

  global.setProperty(rt_, "__bn", std::move(bnObj));

  detail::installMeasureText(rt_, doc_);

  // Capture ECMAScript ToNumber (`+x`) helper once at init so timers reject BigInt/Symbol
  // (including boxed/valueOf BigInt) and resist globalThis.Number mutation.
  std::shared_ptr<jsi::Function> toNumberFn;
  {
    jsi::Value fnVal = rt_.evaluateJavaScript(
        std::make_shared<jsi::StringBuffer>("(function(x){return +x;})"), "bake_to_number.js");
    if (fnVal.isObject() && fnVal.getObject(rt_).isFunction(rt_)) {
      toNumberFn = std::make_shared<jsi::Function>(fnVal.getObject(rt_).getFunction(rt_));
    }
  }

  // Timers: setTimeout / clearTimeout / setInterval / clearInterval (with variadic ...args)
  auto makeTimerSetter = [this, toNumberFn](const char *name, bool repeat) {
    std::string fnName(name);
    return jsi::Function::createFromHostFunction(
        rt_,
        jsi::PropNameID::forAscii(rt_, name),
        1,
        [this, repeat, fnName, toNumberFn](
            jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          if (count < 1) {
            throw detail::makeTypeError(
                rt, "Failed to execute '" + fnName + "': 1 argument required, but only 0 present.");
          }
          if (!args[0].isObject() || !args[0].getObject(rt).isFunction(rt)) {
            throw detail::makeTypeError(
                rt, "Failed to execute '" + fnName + "': parameter 1 is not of type 'Function'.");
          }
          double delay = 0.0;
          if (count >= 2 && !args[1].isUndefined()) {
            double d = detail::toJsNumber(rt, args[1], toNumberFn.get());
            delay = jsi_core::normalizeHostTimerDelayMs(d);
          }
          uint32_t id = jsi_core::allocateNonZeroHandleId(next_timer_id_);
          TimerEntry entry;
          entry.fn = std::make_shared<jsi::Function>(args[0].getObject(rt).getFunction(rt));
          entry.repeat = repeat;
          if (count > 2) {
            entry.args.reserve(count - 2);
            for (size_t i = 2; i < count; ++i) {
              entry.args.emplace_back(rt, args[i]);
            }
          }
          timers_.emplace(id, std::move(entry));
          if (env_.schedule_timeout) {
            env_.schedule_timeout(env_.ctx, id, delay, repeat ? 1 : 0);
          }
          return jsi::Value(static_cast<double>(id));
        });
  };
  auto clearTimerFn = [this, toNumberFn](
                          jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
    if (count >= 1 && !args[0].isUndefined() && !args[0].isNull()) {
      double d = detail::toJsNumber(rt, args[0], toNumberFn.get());
      if (auto id = jsi_core::parseTimerHandleId(d)) {
        timers_.erase(*id);
        if (env_.cancel_timeout) env_.cancel_timeout(env_.ctx, *id);
      }
    }
    return jsi::Value::undefined();
  };
  global.setProperty(rt_, "setTimeout", makeTimerSetter("setTimeout", false));
  global.setProperty(rt_, "setInterval", makeTimerSetter("setInterval", true));
  global.setProperty(
      rt_,
      "clearTimeout",
      jsi::Function::createFromHostFunction(rt_, jsi::PropNameID::forAscii(rt_, "clearTimeout"), 0, clearTimerFn));
  global.setProperty(
      rt_,
      "clearInterval",
      jsi::Function::createFromHostFunction(rt_, jsi::PropNameID::forAscii(rt_, "clearInterval"), 0, clearTimerFn));

  // requestAnimationFrame / cancelAnimationFrame
  global.setProperty(
      rt_,
      "requestAnimationFrame",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "requestAnimationFrame"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) {
              throw detail::makeTypeError(
                  rt, "Failed to execute 'requestAnimationFrame': 1 argument required, but only 0 present.");
            }
            if (!args[0].isObject() || !args[0].getObject(rt).isFunction(rt)) {
              throw detail::makeTypeError(
                  rt, "Failed to execute 'requestAnimationFrame': parameter 1 is not of type 'Function'.");
            }
            uint32_t id = jsi_core::allocateNonZeroHandleId(next_raf_id_);
            rafs_[id] = std::make_shared<jsi::Function>(args[0].getObject(rt).getFunction(rt));
            if (env_.request_raf) env_.request_raf(env_.ctx, id);
            return jsi::Value(static_cast<double>(id));
          }));
  global.setProperty(
      rt_,
      "cancelAnimationFrame",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "cancelAnimationFrame"),
          1,
          [this, toNumberFn](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1 && !args[0].isUndefined() && !args[0].isNull()) {
              double d = detail::toJsNumber(rt, args[0], toNumberFn.get());
              if (auto id = jsi_core::parseTimerHandleId(d)) {
                rafs_.erase(*id);
                if (env_.cancel_raf) env_.cancel_raf(env_.ctx, *id);
              }
            }
            return jsi::Value::undefined();
          }));

  detail::installWebGlobals(rt_, detail::WebGlobalsContext{env_.ctx, env_.now_ms, env_.console_log});
  detail::installWebBootstrap(rt_);

  WorkerManagerConfig wcfg;
  wcfg.load_chunk = [this](const char *chunk_id,
                           std::shared_ptr<const jsi::Buffer> *out_buf,
                           std::string *out_error) -> int {
    if (!env_.load_chunk) {
      if (out_error) *out_error = "worker script loader unavailable";
      return -1;
    }
    return env_.load_chunk(env_.ctx, chunk_id, out_buf, out_error);
  };
  wcfg.wake_main = [this]() {
    if (env_.wake_main) {
      env_.wake_main(env_.ctx);
    }
  };
  wcfg.console_log = [this](int level, const char *msg) {
    if (env_.console_log) {
      env_.console_log(env_.ctx, level, msg);
    }
  };
  wcfg.closed = env_.closed;
  worker_manager_ = std::make_unique<WorkerManager>(std::move(wcfg));
  worker_manager_->install(rt_);
  rt_.drainMicrotasks();
}

} // namespace bake
