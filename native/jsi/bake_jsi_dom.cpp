#include "bake_jsi_internal.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

extern "C" {
struct BakeGpu;
BakeGpu *bake_gpu_new(char *, size_t);
void bake_gpu_free(BakeGpu *);
int bake_gpu_run(BakeGpu *, const uint8_t *, size_t, const uint8_t *, size_t, bake_node *, char *, size_t);
}

namespace bake::detail {

namespace jsi = facebook::jsi;

void installDomBindings(jsi::Runtime &rt, jsi::Object &bnObj, DomBindingsContext ctx) {
  bnObj.setProperty(
      rt,
      "style",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "style"),
          4,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 4) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            uint16_t key = static_cast<uint16_t>(args[1].getNumber());
            double value = args[2].getNumber();
            uint8_t unit = static_cast<uint8_t>(args[3].getNumber());
            bake_node_set_style(node, key, value, unit);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "tryStyleTranslate",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "tryStyleTranslate"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3) return jsi::Value(false);
            return jsi::Value(bake_node_try_style_translate(
                unwrapNode(rt, args[0]), args[1].getNumber(), args[2].getNumber()) != 0);
          }));

  // Direct zero-layout compositor bypasses (for 60/120fps animations & Octane signals)
  bnObj.setProperty(
      rt,
      "transform",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "transform"),
          7,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 7) return jsi::Value(false);
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value(false);
            uint8_t applied = bake_node_set_transform_direct_fast(
                node,
                static_cast<float>(args[1].getNumber()),
                static_cast<float>(args[2].getNumber()),
                static_cast<float>(args[3].getNumber()),
                static_cast<float>(args[4].getNumber()),
                static_cast<float>(args[5].getNumber()),
                static_cast<float>(args[6].getNumber()));
            return jsi::Value(applied != 0);
          }));

  // Keep the checked NativeState alive with the ref's setter. Repeated writes need
  // neither a JS handle clone nor another NativeState lookup or cast.
  bnObj.setProperty(
      rt,
      "bindTranslation",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "bindTranslation"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (!count || !args[0].isObject()) return jsi::Value::undefined();
            auto handle = args[0].getObject(rt);
            if (!handle.hasNativeState<BakeNodeState>(rt)) return jsi::Value::undefined();
            auto state = handle.getNativeState<BakeNodeState>(rt);
            return jsi::Function::createFromHostFunction(
                rt,
                jsi::PropNameID::forAscii(rt, "translate"),
                2,
                [state = std::move(state)](jsi::Runtime &, const jsi::Value &,
                                           const jsi::Value *xy, size_t n) -> jsi::Value {
                  if (n < 2 || !xy[0].isNumber() || !xy[1].isNumber()) return jsi::Value(false);
                  return jsi::Value(bake_node_set_transform_direct_fast(
                      state->node(), 1, 0, 0, 1,
                      static_cast<float>(xy[0].getNumber()), static_cast<float>(xy[1].getNumber())) != 0);
                });
          }));

  bnObj.setProperty(
      rt,
      "translate",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "translate"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3) return jsi::Value(false);
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value(false);
            uint8_t applied = bake_node_set_transform_direct_fast(
                node,
                1.0f,
                0.0f,
                0.0f,
                1.0f,
                static_cast<float>(args[1].getNumber()),
                static_cast<float>(args[2].getNumber()));
            return jsi::Value(applied != 0);
          }));

  bnObj.setProperty(
      rt,
      "opacity",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "opacity"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            bake_node_set_opacity_direct(node, static_cast<float>(args[1].getNumber()));
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "text",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "text"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_text(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "image",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "image"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_image(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "gpu",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "gpu"),
          0,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            char message[1024] = {};
            auto gpu = std::shared_ptr<BakeGpu>(bake_gpu_new(message, sizeof(message)), bake_gpu_free);
            if (!gpu) throw jsi::JSError(rt, message);
            return jsi::Function::createFromHostFunction(
                rt,
                jsi::PropNameID::forAscii(rt, "gpuCommands"),
                5,
                [gpu](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
                  if (!n || !args[0].isString()) throw makeTypeError(rt, "Missing GPU commands");
                  std::string json = args[0].getString(rt).utf8(rt);
                  const uint8_t *data = nullptr;
                  size_t length = 0;
                  if (n >= 4 && args[1].isObject()) {
                    auto ab = args[1].getObject(rt).getArrayBuffer(rt);
                    double start = args[2].asNumber(), len = args[3].asNumber();
                    if (!(start >= 0 && len >= 0 && start + len <= ab.size(rt))) {
                      throw makeTypeError(rt, "Invalid GPU upload range");
                    }
                    length = static_cast<size_t>(len);
                    if (length) data = ab.data(rt) + static_cast<size_t>(start);
                  }
                  char error[2048] = {};
                  int result = bake_gpu_run(
                      gpu.get(),
                      reinterpret_cast<const uint8_t *>(json.data()),
                      json.size(),
                      data,
                      length,
                      n > 4 ? unwrapNode(rt, args[4]) : nullptr,
                      error,
                      sizeof(error));
                  if (result < 0) throw jsi::JSError(rt, error);
                  return jsi::Value(result == 1);
                });
          }));

  auto customFloatsFn = [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
    if (count < 2 || !args[1].isObject()) return jsi::Value(false);
    bake_node *node = unwrapNode(rt, args[0]);
    if (!node) return jsi::Value(false);
    jsi::Object typed = args[1].getObject(rt);
    if (typed.hasProperty(rt, "buffer")) {
      jsi::Value bufVal = typed.getProperty(rt, "buffer");
      if (bufVal.isObject()) {
        jsi::ArrayBuffer ab = bufVal.getObject(rt).getArrayBuffer(rt);
        size_t byte_off = static_cast<size_t>(typed.getProperty(rt, "byteOffset").getNumber());
        size_t elem_len = static_cast<size_t>(typed.getProperty(rt, "length").getNumber());
        if (byte_off + elem_len * sizeof(float) <= ab.size(rt)) {
          const float *ptr = reinterpret_cast<const float *>(ab.data(rt) + byte_off);
          uint8_t applied = bake_node_set_custom_floats_fast(node, ptr, elem_len);
          return jsi::Value(applied != 0);
        }
      }
    }
    if (typed.isArray(rt)) {
      jsi::Array arr = typed.asArray(rt);
      size_t n = arr.size(rt);
      std::vector<float> tmp(n);
      for (size_t i = 0; i < n; ++i) {
        tmp[i] = static_cast<float>(arr.getValueAtIndex(rt, i).getNumber());
      }
      uint8_t applied = bake_node_set_custom_floats_fast(node, tmp.data(), tmp.size());
      return jsi::Value(applied != 0);
    }
    return jsi::Value(false);
  };
  bnObj.setProperty(
      rt, "chart", jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "chart"), 2, customFloatsFn));
  bnObj.setProperty(
      rt,
      "customFloats",
      jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "customFloats"), 2, customFloatsFn));

  bnObj.setProperty(
      rt,
      "customPayload",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "customPayload"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_custom_payload(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "className",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "className"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_class(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "attr",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "attr"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[1].isString()) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string name = args[1].getString(rt).utf8(rt);
            if (count < 3 || args[2].isNull() || args[2].isUndefined()) {
              bake_node_set_attr(node, name.data(), name.size(), nullptr, 0);
            } else {
              std::string val = args[2].isString() ? args[2].getString(rt).utf8(rt) : valueToLogString(rt, args[2]);
              bake_node_set_attr(node, name.data(), name.size(), val.data(), val.size());
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "stylesheet",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "stylesheet"),
          2,
          // stylesheet(css): add css unless it is loaded. stylesheet(css, key): the stylesheet
          // named key is css, replaced where it stands in the cascade (empty css removes it).
          [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) return jsi::Value(false);
            std::string css = args[0].getString(rt).utf8(rt);
            std::string key = count > 1 && args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            int rc = key.empty() ? bake_doc_load_stylesheet(doc, css.data(), css.size())
                                 : bake_doc_set_stylesheet(doc, key.data(), key.size(), css.data(), css.size());
            return jsi::Value(rc == 0);
          }));

  bnObj.setProperty(
      rt,
      "handlers",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "handlers"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            uint32_t mask = static_cast<uint32_t>(args[1].getNumber());
            bake_node_set_handlers(node, mask);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "insert",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "insert"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *parent = unwrapNode(rt, args[0]);
            bake_node *child = unwrapNode(rt, args[1]);
            bake_node *before = (count >= 3 && !args[2].isNull() && !args[2].isUndefined())
                                    ? unwrapNode(rt, args[2])
                                    : nullptr;
            if (parent && child) bake_node_insert(parent, child, before);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "remove",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "remove"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *parent = unwrapNode(rt, args[0]);
            bake_node *child = unwrapNode(rt, args[1]);
            if (parent && child) bake_node_remove(parent, child);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "clear",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "clear"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value::undefined();
            bake_node *parent = unwrapNode(rt, args[0]);
            if (parent) bake_node_clear_children(parent);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "commit",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "commit"),
          0,
          [doc = ctx.doc, env_ctx = ctx.env_ctx, on_commit = ctx.on_commit](
              jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            bake_commit_stats stats{};
            bake_doc_commit_current(doc, &stats);
            if (on_commit &&
                (stats.host_calls > 0 || stats.layout_ms > 0.0 ||
                 bake_doc_has_active_motion(doc) != 0)) {
              on_commit(env_ctx, stats);
            }
            jsi::Object out(rt);
            out.setProperty(rt, "nodesVisited", static_cast<double>(stats.nodes_visited));
            out.setProperty(rt, "hostCalls", static_cast<double>(stats.host_calls));
            out.setProperty(rt, "layoutMs", stats.layout_ms);
            return out;
          }));

  bnObj.setProperty(
      rt,
      "key",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "key"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value(0.0);
            bake_node *node = unwrapNode(rt, args[0]);
            return jsi::Value(node_event_key(node));
          }));

  bnObj.setProperty(
      rt,
      "rect",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "rect"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            bake_frame f{0, 0, 0, 0};
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                bake_node_get_rect(node, &f);
              }
            }
            jsi::Object o(rt);
            o.setProperty(rt, "x", static_cast<double>(f.x));
            o.setProperty(rt, "y", static_cast<double>(f.y));
            o.setProperty(rt, "width", static_cast<double>(f.w));
            o.setProperty(rt, "height", static_cast<double>(f.h));
            return o;
          }));

  bnObj.setProperty(
      rt,
      "offsetMetrics",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "offsetMetrics"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            bake_offset_metrics m{0, 0, 0, 0, 0, 0, 0, 0, nullptr};
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                bake_node_get_offset_metrics(node, &m);
              }
            }
            jsi::Object o(rt);
            o.setProperty(rt, "left", static_cast<double>(m.offset_left));
            o.setProperty(rt, "top", static_cast<double>(m.offset_top));
            o.setProperty(rt, "width", static_cast<double>(m.offset_width));
            o.setProperty(rt, "height", static_cast<double>(m.offset_height));
            o.setProperty(rt, "clientLeft", static_cast<double>(m.client_left));
            o.setProperty(rt, "clientTop", static_cast<double>(m.client_top));
            o.setProperty(rt, "clientWidth", static_cast<double>(m.client_width));
            o.setProperty(rt, "clientHeight", static_cast<double>(m.client_height));
            o.setProperty(rt, "parentKey", m.offset_parent ? node_event_key(m.offset_parent) : 0.0);
            return o;
          }));

  bnObj.setProperty(
      rt,
      "scrollSize",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "scrollSize"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            bake_frame f{0, 0, 0, 0};
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                bake_node_get_scroll_size(node, &f);
              }
            }
            jsi::Object o(rt);
            o.setProperty(rt, "width", static_cast<double>(f.w));
            o.setProperty(rt, "height", static_cast<double>(f.h));
            return o;
          }));

  bnObj.setProperty(
      rt,
      "computedStyle",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "computedStyle"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[1].isString()) {
              return jsi::String::createFromUtf8(rt, "");
            }
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) {
              return jsi::String::createFromUtf8(rt, "");
            }
            std::string prop = args[1].getString(rt).utf8(rt);
            char stack_buf[512];
            size_t need = bake_node_computed_style(node, prop.data(), prop.size(), stack_buf, sizeof(stack_buf));
            if (need == 0) {
              return jsi::String::createFromUtf8(rt, "");
            }
            if (need < sizeof(stack_buf)) {
              return jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(stack_buf), need);
            }
            std::string big(need + 1, '\0');
            bake_node_computed_style(node, prop.data(), prop.size(), big.data(), big.size());
            return jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(big.data()), need);
          }));

  bnObj.setProperty(
      rt,
      "focus",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "focus"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                uint8_t vis = (count >= 2 && args[1].isBool() && args[1].getBool()) ? 1 : 0;
                bake_node_focus(node, vis);
              }
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "blur",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "blur"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) bake_node_blur(node);
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "scrollTo",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "scrollTo"),
          4,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 3) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                float x = static_cast<float>(args[1].getNumber());
                float y = static_cast<float>(args[2].getNumber());
                uint8_t anim = (count >= 4 && args[3].isBool() && args[3].getBool()) ? 1 : 0;
                bake_node_scroll_to(node, x, y, anim);
              }
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "showPopover",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "showPopover"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                uint8_t ld = (count >= 2 && args[1].isBool() && !args[1].getBool()) ? 0 : 1;
                // The third argument, the node that showed the popover (`{ source }`), if any.
                bake_node *source = count >= 3 ? unwrapNode(rt, args[2]) : nullptr;
                bake_node_show_popover_from(node, ld, source);
              }
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "showModal",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "showModal"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) bake_node_show_modal(node);
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "hideOverlay",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "hideOverlay"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) bake_node_hide_overlay(node);
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt,
      "styleKeyCount",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "styleKeyCount"),
          0,
          [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            return jsi::Value(static_cast<double>(bake_style_key_count()));
          }));

  bnObj.setProperty(
      rt,
      "styleKeyName",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "styleKeyName"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
            const char *n = bake_style_key_name(static_cast<uint16_t>(args[0].getNumber()));
            return n ? jsi::Value(jsi::String::createFromUtf8(rt, n)) : jsi::Value::null();
          }));

  bnObj.setProperty(
      rt,
      "tagCount",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "tagCount"),
          0,
          [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            return jsi::Value(static_cast<double>(bake_tag_count()));
          }));

  bnObj.setProperty(
      rt,
      "tagName",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "tagName"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
            const char *n = bake_tag_name(static_cast<uint32_t>(args[0].getNumber()));
            return n ? jsi::Value(jsi::String::createFromUtf8(rt, n)) : jsi::Value::null();
          }));
}

} // namespace bake::detail
