#ifndef BAKE_JSI_INTERNAL_H
#define BAKE_JSI_INTERNAL_H

#include <cstdint>
#include <functional>
#include <memory>
#include <string>

#include "bake_jsi.h"
#include "bake_jsi_core.h"

namespace bake::detail {

inline const uint8_t *utf8Bytes(const std::string &value) {
  return reinterpret_cast<const uint8_t *>(value.data());
}

// Single-definition NativeState for DOM nodes; out-of-line ~BakeNodeState() in
// bake_jsi_value.cpp guarantees a single vtable and RTTI typeinfo across all TUs.
class BakeNodeState final : public facebook::jsi::NativeState {
public:
  BakeNodeState(bake_node *node, bool is_root, std::shared_ptr<JsiFinalizerStats> stats);
  ~BakeNodeState() override;

  bake_node *node() const { return node_; }

private:
  bake_node *node_;
  bool is_root_;
  std::shared_ptr<JsiFinalizerStats> stats_;
};

uint64_t currentThreadHash();
bake_node *unwrapNode(facebook::jsi::Runtime &rt, const facebook::jsi::Value &val);
facebook::jsi::Value hostError(facebook::jsi::Runtime &rt, const std::string &msg,
                               jsi_core::ErrorSource source);
facebook::jsi::JSError makeTypeError(facebook::jsi::Runtime &rt, const std::string &msg);
facebook::jsi::JSError makeDOMException(facebook::jsi::Runtime &rt, const std::string &msg,
                                        const char *name);
double toJsNumber(facebook::jsi::Runtime &rt, const facebook::jsi::Value &v,
                  facebook::jsi::Function *toNumberFn = nullptr);
std::string valueToLogString(facebook::jsi::Runtime &rt, const facebook::jsi::Value &v);
bake_jsi_value jsiToValue(facebook::jsi::Runtime &rt, const facebook::jsi::Value &v, int depth = 0);
facebook::jsi::Value valueToJsi(facebook::jsi::Runtime &rt, const bake_jsi_value *v);

// Explicit dependency contexts for modular installers. Every JSI host-function
// lambda captures required fields by value so nothing dangles after install().
struct DomBindingsContext {
  JsiDocHandle doc{};
  void *env_ctx = nullptr;
  void (*on_commit)(void *, const bake_commit_stats &) = nullptr;
  void (*root_window_origin)(void *, float *, float *) = nullptr;
  std::function<void(size_t)> report_waiting;
};

struct HostBridgeContext {
  JsiEnv env;
  jsi_core::RequestIdSequence *request_ids = nullptr;
  std::function<void(uint32_t, std::shared_ptr<facebook::jsi::Function>,
                     std::shared_ptr<facebook::jsi::Function>, bool)>
      register_promise;
  std::function<void(uint32_t, std::shared_ptr<facebook::jsi::Function>,
                     std::shared_ptr<facebook::jsi::Function>)>
      register_fetch;
  std::function<void(uint32_t)> erase_fetch;
};

struct WebGlobalsContext {
  void *env_ctx = nullptr;
  double (*now_ms)(void *) = nullptr;
  void (*console_log)(void *, int, const char *) = nullptr;
};

void installDomBindings(facebook::jsi::Runtime &rt, facebook::jsi::Object &bnObj,
                        DomBindingsContext ctx);
void installHostBridgeBindings(facebook::jsi::Runtime &rt, facebook::jsi::Object &bnObj,
                               HostBridgeContext ctx);
void installIntl(facebook::jsi::Runtime &rt);
void installMeasureText(facebook::jsi::Runtime &rt, JsiDocHandle doc);
void installWebGlobals(facebook::jsi::Runtime &rt, WebGlobalsContext ctx);
void installUrlBindings(facebook::jsi::Runtime &rt, facebook::jsi::Object &bnObj);
void installWebBootstrap(facebook::jsi::Runtime &rt);

} // namespace bake::detail

#endif // BAKE_JSI_INTERNAL_H
