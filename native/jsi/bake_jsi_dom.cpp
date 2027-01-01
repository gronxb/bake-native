#include "bake_jsi_internal.h"

#include <cmath>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

extern "C" {
struct BakeGpu;
BakeGpu *bake_gpu_new(char *, size_t);
void bake_gpu_free(BakeGpu *);
int bake_gpu_run(BakeGpu *, const uint8_t *, size_t, const uint8_t *, size_t, JsiDocHandle, bake_node *, char *, size_t);
}

namespace bake::detail {

namespace jsi = facebook::jsi;

// A text of the core, or nothing when it is empty. `write` fills a buffer and returns the length, which can be more
// than the buffer takes.
template <typename Write>
static std::optional<jsi::String> coreText(jsi::Runtime &rt, Write &&write) {
  uint8_t stack_buf[512];
  size_t need = write(stack_buf, sizeof(stack_buf));
  if (need == 0) return std::nullopt;
  if (need < sizeof(stack_buf)) return jsi::String::createFromUtf8(rt, stack_buf, need);
  std::vector<uint8_t> big(need + 1);
  write(big.data(), big.size());
  return jsi::String::createFromUtf8(rt, big.data(), need);
}

// Bound the conversion by both the backing buffer and the JS safe integer range.
static bool bufferIndex(const jsi::Value &value, size_t limit, size_t &out) {
  if (!value.isNumber()) return false;
  double n = value.getNumber();
  if (!std::isfinite(n) || n < 0 || n > 9007199254740991.0 || n > limit || std::trunc(n) != n)
    return false;
  out = static_cast<size_t>(n);
  return true;
}

// Adjacent style writes usually share a handle. Promote it only on the second
// write so a walk over distinct nodes creates no weak handles. An expired weak
// object cannot match a JS object, even if the allocator reused a node address.
class StyleTarget {
  std::optional<jsi::WeakObject> handle_;
  bake_node *last_ = nullptr;

public:
  bake_node *resolve(jsi::Runtime &rt, const jsi::Value &value) {
    if (!value.isObject()) return nullptr;
    if (handle_) {
      if (jsi::Value::strictEquals(rt, value, handle_->lock(rt))) return last_;
      handle_.reset();
    }
    auto *node = unwrapNode(rt, value);
    if (node && node == last_) handle_.emplace(rt, value.getObject(rt));
    last_ = node;
    return node;
  }
};

void installDomBindings(jsi::Runtime &rt, jsi::Object &bnObj, DomBindingsContext ctx) {
  auto bind = [&](const char *name, unsigned arity, jsi::HostFunctionType fn) {
    auto id = jsi::PropNameID::forAscii(rt, name);
    bnObj.setProperty(rt, name, jsi::Function::createFromHostFunction(rt, id, arity, std::move(fn)));
  };

  bind("bindKeyboard", 4,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *a, size_t n) {
        if (n == 4 && a[1].isNumber() && a[2].isNumber() && a[3].isNumber()) {
          const double kind = a[1].getNumber(), offset = a[2].getNumber(), closed = a[3].getNumber();
          constexpr double limit = std::numeric_limits<float>::max();
          if (kind >= 0 && kind <= 8 && kind == std::trunc(kind) &&
              std::abs(offset) <= limit && std::abs(closed) <= limit &&
              (kind != 5 || (offset >= 0 && closed >= 0)))
            doc.ops->bind_keyboard(doc.ctx, unwrapNode(rt, a[0]), static_cast<uint8_t>(kind),
                static_cast<float>(offset), static_cast<float>(closed));
        }
        return jsi::Value::undefined();
      });
  bind("observeKeyboard", 2,
      [doc = ctx.doc](jsi::Runtime &, const jsi::Value &, const jsi::Value *a, size_t n) {
        if (n >= 2 && a[0].isNumber() && a[1].isBool()) {
          double bit = a[0].getNumber();
          if (bit == 1 || bit == 2)
            bake_jsi_core_observe_keyboard(doc.ctx, static_cast<uint8_t>(bit), a[1].getBool());
        }
        return jsi::Value::undefined();
      });
  bind("keyboardState", 0,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        double v[7]{};
        if (!bake_jsi_core_read_keyboard(doc.ctx, v)) return jsi::Value::undefined();
        static const char *keyboard[] = {"height", "targetHeight", "bottomInset", "progress", "duration"};
        static const char *phases[] = {"didHide", "didShow", "willShow", "willHide", "move"};
        jsi::Object result(rt);
        for (int i = 0; i < 5; ++i) result.setProperty(rt, keyboard[i], v[i]);
        result.setProperty(rt, "visible", v[6] != 0);
        result.setProperty(rt, "state", jsi::String::createFromAscii(rt, phases[v[5] < 5 ? int(v[5]) : 0]));
        return result;
      });

  bind("style", 4,
      [doc = ctx.doc, target = std::make_shared<StyleTarget>()](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 4) return jsi::Value::undefined();
        bake_node *node = target->resolve(rt, args[0]);
        if (!node) return jsi::Value::undefined();
        uint16_t key = static_cast<uint16_t>(args[1].getNumber());
        double value = args[2].getNumber();
        uint8_t unit = static_cast<uint8_t>(args[3].getNumber());
        if (bake_jsi_core_set_style(doc.ctx, node, key, value, unit)) {
          doc.ops->publish_background(doc.ctx, node);
        }
        return jsi::Value::undefined();
      });

  bind("tryStyleTranslate", 3,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 3) return jsi::Value(false);
        return jsi::Value(doc.ops->try_translate(doc.ctx,
            unwrapNode(rt, args[0]), args[1].getNumber(), args[2].getNumber()) != 0);
      });

  // Direct zero-layout compositor bypasses (for 60/120fps animations & Octane signals)
  bind("transform", 7,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 7) return jsi::Value(false);
        bake_node *node = unwrapNode(rt, args[0]);
        if (!node) return jsi::Value(false);
        const bake_transform2d matrix{
            static_cast<float>(args[1].getNumber()),
            static_cast<float>(args[2].getNumber()),
            static_cast<float>(args[3].getNumber()),
            static_cast<float>(args[4].getNumber()),
            static_cast<float>(args[5].getNumber()),
            static_cast<float>(args[6].getNumber())};
        return jsi::Value(doc.ops->transform_direct(doc.ctx, node, &matrix) != 0);
      });

  // Keep the checked NativeState alive with the ref's setter. Repeated writes need
  // neither a JS handle clone nor another NativeState lookup or cast.
  bind("bindTranslation", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (!count || !args[0].isObject()) return jsi::Value::undefined();
        auto handle = args[0].getObject(rt);
        if (!handle.hasNativeState<BakeNodeState>(rt)) return jsi::Value::undefined();
        auto state = handle.getNativeState<BakeNodeState>(rt);
        return jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, "translate"),
            2,
            [doc, state = std::move(state)](jsi::Runtime &, const jsi::Value &,
                                            const jsi::Value *xy, size_t n) -> jsi::Value {
              if (n < 2 || !xy[0].isNumber() || !xy[1].isNumber()) return jsi::Value(false);
              const bake_transform2d matrix{1, 0, 0, 1,
                  static_cast<float>(xy[0].getNumber()), static_cast<float>(xy[1].getNumber())};
              return jsi::Value(doc.ops->transform_direct(doc.ctx, state->node(), &matrix) != 0);
            });
      });

  bind("translate", 3,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 3) return jsi::Value(false);
        bake_node *node = unwrapNode(rt, args[0]);
        if (!node) return jsi::Value(false);
        const bake_transform2d matrix{
            1, 0, 0, 1,
            static_cast<float>(args[1].getNumber()),
            static_cast<float>(args[2].getNumber())};
        return jsi::Value(doc.ops->transform_direct(doc.ctx, node, &matrix) != 0);
      });

  bind("opacity", 2,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 2) return jsi::Value::undefined();
        bake_node *node = unwrapNode(rt, args[0]);
        if (!node) return jsi::Value::undefined();
        doc.ops->opacity_direct(doc.ctx, node, static_cast<float>(args[1].getNumber()));
        return jsi::Value::undefined();
      });

  auto bindString = [&](const char *name, uint8_t field) {
    bind(name, 2,
        [doc = ctx.doc, field](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
          if (count < 2) return jsi::Value::undefined();
          if (auto *node = unwrapNode(rt, args[0])) {
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            doc.ops->set_string(doc.ctx, node, field, utf8Bytes(utf8), utf8.size());
          }
          return jsi::Value::undefined();
        });
  };
  bindString("text", JSI_TEXT);
  bindString("image", JSI_IMAGE);
  bindString("className", JSI_CLASS);
  bindString("customPayload", JSI_CUSTOM_PAYLOAD);

  bind("gpu", 0,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        char message[1024] = {};
        auto gpu = std::shared_ptr<BakeGpu>(bake_gpu_new(message, sizeof(message)), bake_gpu_free);
        if (!gpu) throw jsi::JSError(rt, message);
        return jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, "gpuCommands"),
            5,
            [gpu, doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
              if (!n || !args[0].isString()) throw makeTypeError(rt, "Missing GPU commands");
              std::string json = args[0].getString(rt).utf8(rt);
              const uint8_t *data = nullptr;
              size_t length = 0;
              if (n >= 4 && args[1].isObject()) {
                auto buffer = args[1].getObject(rt);
                if (!buffer.isArrayBuffer(rt)) throw makeTypeError(rt, "Invalid GPU buffer");
                auto ab = buffer.getArrayBuffer(rt);
                size_t start;
                if (!bufferIndex(args[2], ab.size(rt), start) ||
                    !bufferIndex(args[3], ab.size(rt) - start, length)) {
                  throw makeTypeError(rt, "Invalid GPU upload range");
                }
                if (length) data = ab.data(rt) + start;
              }
              char error[2048] = {};
              int result = bake_gpu_run(
                  gpu.get(),
                  reinterpret_cast<const uint8_t *>(json.data()),
                  json.size(),
                  data,
                  length,
                  doc,
                  n > 4 ? unwrapNode(rt, args[4]) : nullptr,
                  error,
                  sizeof(error));
              if (result < 0) throw jsi::JSError(rt, error);
              return jsi::Value(result == 1);
            });
      });

  auto customFloatsFn = [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
    if (count < 2 || !args[1].isObject()) return jsi::Value(false);
    bake_node *node = unwrapNode(rt, args[0]);
    if (!node) return jsi::Value(false);
    jsi::Object typed = args[1].getObject(rt);
    if (typed.hasProperty(rt, "buffer")) {
      jsi::Value bufVal = typed.getProperty(rt, "buffer");
      if (!bufVal.isObject() || !bufVal.getObject(rt).isArrayBuffer(rt)) return jsi::Value(false);
      auto ab = bufVal.getObject(rt).getArrayBuffer(rt);
      auto offset = typed.getProperty(rt, "byteOffset");
      auto length = typed.getProperty(rt, "length");
      size_t byte_off, elem_len;
      if (!bufferIndex(offset, ab.size(rt), byte_off) || byte_off % alignof(float) != 0 ||
          !bufferIndex(length, (ab.size(rt) - byte_off) / sizeof(float), elem_len))
        return jsi::Value(false);
      auto ptr = elem_len ? reinterpret_cast<const float *>(ab.data(rt) + byte_off) : nullptr;
      return jsi::Value(bake_jsi_core_set_custom_floats(doc, node, ptr, elem_len) != 0);
    }
    if (typed.isArray(rt)) {
      jsi::Array arr = typed.asArray(rt);
      size_t n = arr.size(rt);
      std::vector<float> tmp(n);
      for (size_t i = 0; i < n; ++i) {
        tmp[i] = static_cast<float>(arr.getValueAtIndex(rt, i).getNumber());
      }
      uint8_t applied = bake_jsi_core_set_custom_floats(doc, node, tmp.data(), tmp.size());
      return jsi::Value(applied != 0);
    }
    return jsi::Value(false);
  };
  bind("chart", 2, customFloatsFn);
  bind("customFloats", 2, customFloatsFn);

  bind("attr", 3,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 2 || !args[1].isString()) return jsi::Value::undefined();
        bake_node *node = unwrapNode(rt, args[0]);
        if (!node) return jsi::Value::undefined();
        std::string name = args[1].getString(rt).utf8(rt);
        if (count < 3 || args[2].isNull() || args[2].isUndefined()) {
          bake_jsi_core_set_attr(doc.ctx, node, utf8Bytes(name), name.size(), nullptr, 0, 1);
        } else {
          std::string val = args[2].isString() ? args[2].getString(rt).utf8(rt) : valueToLogString(rt, args[2]);
          bake_jsi_core_set_attr(doc.ctx, node, utf8Bytes(name), name.size(), utf8Bytes(val), val.size(), 0);
        }
        return jsi::Value::undefined();
      });

  bind("lintInlineStyle", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1 || !args[0].isString()) {
          return jsi::Value::null();
        }
        std::string css = args[0].getString(rt).utf8(rt);
        auto refused = coreText(rt, [&](uint8_t *buf, size_t cap) {
          return bake_jsi_core_lint_inline_style(doc.ctx, utf8Bytes(css), css.size(), buf, cap);
        });
        return refused ? jsi::Value(std::move(*refused)) : jsi::Value::null();
      });

  bind("stylesheet", 2,
      // stylesheet(css): add css unless it is loaded. stylesheet(css, key): the stylesheet
      // named key is css, replaced where it stands in the cascade (empty css removes it).
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1 || !args[0].isString()) return jsi::Value(false);
        std::string css = args[0].getString(rt).utf8(rt);
        std::string key = count > 1 && args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
        int rc = bake_jsi_core_stylesheet(doc.ctx, utf8Bytes(key), key.size(), utf8Bytes(css), css.size());
        return jsi::Value(rc == 0);
      });

  bind("handlers", 2,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 2) return jsi::Value::undefined();
        bake_node *node = unwrapNode(rt, args[0]);
        if (!node) return jsi::Value::undefined();
        uint32_t mask = static_cast<uint32_t>(args[1].getNumber());
        bake_jsi_core_set_handlers(doc.ctx, node, mask);
        return jsi::Value::undefined();
      });

  bind("insert", 3,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 2) return jsi::Value::undefined();
        bake_node *parent = unwrapNode(rt, args[0]);
        bake_node *child = unwrapNode(rt, args[1]);
        bake_node *before = (count >= 3 && !args[2].isNull() && !args[2].isUndefined())
                                ? unwrapNode(rt, args[2])
                                : nullptr;
        // An accepted insert returns undefined. A refused one returns its reason.
        uint8_t refused = parent && child ? bake_jsi_core_insert(doc, parent, child, before) : 0;
        return refused ? jsi::Value(static_cast<int>(refused)) : jsi::Value::undefined();
      });

  bind("remove", 2,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 2) return jsi::Value::undefined();
        bake_node *parent = unwrapNode(rt, args[0]);
        bake_node *child = unwrapNode(rt, args[1]);
        if (parent && child) bake_jsi_core_remove(doc, parent, child);
        return jsi::Value::undefined();
      });

  bind("clear", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1) return jsi::Value::undefined();
        bake_node *parent = unwrapNode(rt, args[0]);
        if (parent) bake_jsi_core_clear(doc, parent);
        return jsi::Value::undefined();
      });

  bind("commit", 0,
      [doc = ctx.doc, env_ctx = ctx.env_ctx, on_commit = ctx.on_commit](
          jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        bake_commit_stats stats{};
        bake_node *focus = nullptr;
        bool motion = doc.ops->commit_current(doc.ctx, &stats, &focus) != 0;
        // A canvas frame or inline accessibility change can require a host
        // refresh without layout or a packed view mutation. Idle commits stay silent.
        if (on_commit && (stats.nodes_visited || stats.host_calls || stats.layout_ms > 0.0 || motion)) {
          on_commit(env_ctx, stats);
        }
        jsi::Object out(rt);
        out.setProperty(rt, "nodesVisited", static_cast<double>(stats.nodes_visited));
        out.setProperty(rt, "hostCalls", static_cast<double>(stats.host_calls));
        out.setProperty(rt, "layoutMs", stats.layout_ms);
        if (focus) out.setProperty(rt, "focusKey", node_event_key(focus));
        return out;
      });

  bind("key", 1,
      [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1) return jsi::Value(0.0);
        bake_node *node = unwrapNode(rt, args[0]);
        return jsi::Value(node_event_key(node));
      });

  auto bindFrame = [&](const char *name, uint8_t query) {
    bind(name, 1,
        [doc = ctx.doc, query](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          float f[4]{};
          if (count >= 1) {
            if (bake_node *node = unwrapNode(rt, args[0])) {
              bake_jsi_core_geometry(doc.ctx, node, query, f);
            }
          }
          jsi::Object o(rt);
          o.setProperty(rt, "x", static_cast<double>(f[0]));
          o.setProperty(rt, "y", static_cast<double>(f[1]));
          o.setProperty(rt, "width", static_cast<double>(f[2]));
          o.setProperty(rt, "height", static_cast<double>(f[3]));
          return o;
        });
  };
  bindFrame("localRect", JSI_RECT);
  bindFrame("layoutFrame", JSI_LAYOUT_FRAME);

  bind("layoutChanges", 0,
      [doc = ctx.doc](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        return jsi::Value(static_cast<double>(bake_jsi_core_layout_changes(doc.ctx)));
      });

  bind("rootWindowOrigin", 0,
      [env_ctx = ctx.env_ctx, root_origin = ctx.root_window_origin](
          jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        float ox = 0.0f;
        float oy = 0.0f;
        if (root_origin) {
          root_origin(env_ctx, &ox, &oy);
        }
        jsi::Object o(rt);
        o.setProperty(rt, "x", static_cast<double>(ox));
        o.setProperty(rt, "y", static_cast<double>(oy));
        return o;
      });

  bind("isInModal", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        float f[4]{};
        if (count >= 1) {
          if (bake_node *node = unwrapNode(rt, args[0])) {
            bake_jsi_core_geometry(doc.ctx, node, JSI_IS_IN_MODAL, f);
          }
        }
        return jsi::Value(f[0] != 0.0f);
      });

  // Both `rect` (getBoundingClientRect) and `measureInWindow` return OS window coordinates
  // (adding the host's root window origin on the page and skipping it inside a hoisted <Modal>).
  auto bindWindowRect = [&](const char *name) {
    bind(name, 1,
        [doc = ctx.doc, env_ctx = ctx.env_ctx, root_origin = ctx.root_window_origin](
            jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          float f[4]{};
          if (count >= 1) {
            if (bake_node *node = unwrapNode(rt, args[0])) {
              float ox = 0.0f;
              float oy = 0.0f;
              if (root_origin) {
                root_origin(env_ctx, &ox, &oy);
              }
              bake_jsi_core_measure_in_window(doc.ctx, node, ox, oy, f);
            }
          }
          jsi::Object o(rt);
          o.setProperty(rt, "x", static_cast<double>(f[0]));
          o.setProperty(rt, "y", static_cast<double>(f[1]));
          o.setProperty(rt, "width", static_cast<double>(f[2]));
          o.setProperty(rt, "height", static_cast<double>(f[3]));
          return o;
        });
  };
  bindWindowRect("rect");
  bindWindowRect("measureInWindow");

  bind("scrollSize", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        float f[6]{};
        if (count >= 1) {
          if (bake_node *node = unwrapNode(rt, args[0])) {
            bake_jsi_core_scroll_state(doc.ctx, node, f);
          }
        }
        jsi::Object o(rt);
        o.setProperty(rt, "width", static_cast<double>(f[0]));
        o.setProperty(rt, "height", static_cast<double>(f[1]));
        o.setProperty(rt, "x", static_cast<double>(f[2]));
        o.setProperty(rt, "y", static_cast<double>(f[3]));
        // The far end of `scrollLeft` and of `scrollTop`, only when the content starts at its right or lower end.
        if (f[4] < 0) o.setProperty(rt, "left", static_cast<double>(f[4]));
        if (f[5] < 0) o.setProperty(rt, "top", static_cast<double>(f[5]));
        return o;
      });

  // The whole record of readElementGeometry (packages/core/src/signal/geometry.js) in one call. The last number is the key
  // of offsetParent, 0 when there is none.
  bind("elementGeometry", 1,
      [doc = ctx.doc, env_ctx = ctx.env_ctx, root_origin = ctx.root_window_origin](
          jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        float f[16]{};
        double parent_key = 0.0;
        if (bake_node *node = count >= 1 ? unwrapNode(rt, args[0]) : nullptr) {
          float ox = 0.0f;
          float oy = 0.0f;
          if (root_origin) {
            root_origin(env_ctx, &ox, &oy);
          }
          if (bake_node *parent = bake_jsi_core_element_geometry(doc.ctx, node, ox, oy, f)) {
            parent_key = node_event_key(parent);
          }
        }
        jsi::Array record(rt, 17);
        for (size_t i = 0; i < 16; i++) {
          record.setValueAtIndex(rt, i, static_cast<double>(f[i]));
        }
        record.setValueAtIndex(rt, 16, parent_key);
        return record;
      });

  bind("computedStyle", 2,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 2 || !args[1].isString()) {
          return jsi::String::createFromUtf8(rt, "");
        }
        bake_node *node = unwrapNode(rt, args[0]);
        if (!node) {
          return jsi::String::createFromUtf8(rt, "");
        }
        std::string prop = args[1].getString(rt).utf8(rt);
        auto value = coreText(rt, [&](uint8_t *buf, size_t cap) {
          return bake_jsi_core_computed_style(doc.ctx, node, utf8Bytes(prop), prop.size(), buf, cap);
        });
        return value ? std::move(*value) : jsi::String::createFromUtf8(rt, "");
      });

  // matchMedia (packages/core/src/media-query.js) over the evaluator of `@media`.
  bind("mediaText", 1,
      [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        std::string query = count >= 1 && args[0].isString() ? args[0].getString(rt).utf8(rt) : "";
        auto media = coreText(rt, [&](uint8_t *buf, size_t cap) {
          return bake_jsi_core_media_text(utf8Bytes(query), query.size(), buf, cap);
        });
        return media ? std::move(*media) : jsi::String::createFromUtf8(rt, "");
      });

  bind("mediaMatches", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        std::string query = count >= 1 && args[0].isString() ? args[0].getString(rt).utf8(rt) : "";
        return jsi::Value(bake_jsi_core_media_matches(doc.ctx, utf8Bytes(query), query.size()) != 0);
      });

  // Whether any list has a listener. Without one a change of the environment never calls JavaScript.
  bind("watchMedia", 1,
      [doc = ctx.doc](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        bake_jsi_core_watch_media(doc.ctx, count >= 1 && args[0].isBool() && args[0].getBool() ? 1 : 0);
        return jsi::Value::undefined();
      });

  // focus(node, givesBack = false): true when a dialog closed. The app did not ask, so a focused field opens no keyboard.
  bind("focus", 2,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 1) {
          if (bake_node *node = unwrapNode(rt, args[0])) {
            bool gives_back = count >= 2 && args[1].isBool() && args[1].getBool();
            doc.ops->focus(doc.ctx, node, JSI_FOCUS, gives_back ? 1 : 0);
          }
        }
        return jsi::Value::undefined();
      });

  bind("blur", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 1) {
          if (bake_node *node = unwrapNode(rt, args[0])) doc.ops->focus(doc.ctx, node, JSI_BLUR, 0);
        }
        return jsi::Value::undefined();
      });

  // focusReport(node, focused): what the host did. Unlike focus and blur it sends the host nothing.
  bind("focusReport", 2,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 2 && args[1].isBool()) {
          if (bake_node *node = unwrapNode(rt, args[0]))
            doc.ops->focus(doc.ctx, node, JSI_FOCUS_REPORT, args[1].getBool() ? 1 : 0);
        }
        return jsi::Value::undefined();
      });

  // Returns true when the scroll waits for the next commit.
  bind("scrollTo", 4,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 3) {
          if (bake_node *node = unwrapNode(rt, args[0])) {
            float x = static_cast<float>(args[1].getNumber());
            float y = static_cast<float>(args[2].getNumber());
            uint8_t anim = (count >= 4 && args[3].isBool() && args[3].getBool()) ? 1 : 0;
            if (doc.ops->scroll_to(doc.ctx, node, x, y, anim)) return jsi::Value(true);
          }
        }
        return jsi::Value::undefined();
      });

  bind("showModal", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 1) {
          if (bake_node *node = unwrapNode(rt, args[0])) {
            auto *opener = count > 1 ? unwrapNode(rt, args[1]) : nullptr;
            bake_jsi_core_overlay(doc, node, JSI_MODAL, opener);
          }
        }
        return jsi::Value::undefined();
      });

  bind("hideOverlay", 1,
      [doc = ctx.doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 1) {
          if (bake_node *node = unwrapNode(rt, args[0])) bake_jsi_core_overlay(doc, node, JSI_HIDE, nullptr);
        }
        return jsi::Value::undefined();
      });

  bind("styleKeyCount", 0,
      [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        return jsi::Value(static_cast<double>(bake_style_key_count()));
      });

  bind("styleKeyName", 1,
      [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
        const char *n = bake_style_key_name(static_cast<uint16_t>(args[0].getNumber()));
        return n ? jsi::Value(jsi::String::createFromUtf8(rt, n)) : jsi::Value::null();
      });

  bind("tagCount", 0,
      [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        return jsi::Value(static_cast<double>(bake_tag_count()));
      });

  bind("tagName", 1,
      [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
        const char *n = bake_tag_name(static_cast<uint32_t>(args[0].getNumber()));
        return n ? jsi::Value(jsi::String::createFromUtf8(rt, n)) : jsi::Value::null();
      });
}

} // namespace bake::detail
