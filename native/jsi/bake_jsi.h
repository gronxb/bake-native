#ifndef BAKE_JSI_H
#define BAKE_JSI_H

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <jsi/jsi.h>

#include "bake_core.h"
#include "bake_jsi_doc.h"
#include "bake_worker.h"

struct bake_jsi_value {
  bake_jsi_value_kind kind = BAKE_JSI_UNDEFINED;
  uint8_t boolean = 0;
  double number = 0.0;
  std::string str;
  std::vector<uint8_t> bytes;
  std::vector<std::string> keys;
  std::vector<bake_jsi_value> items;
};

namespace bake {

// Canonical 48-bit virtual address fits exactly in JS IEEE-754 double (53-bit mantissa)
// even on Android ARM64 with Top-Byte Ignore (TBI) / Scudo tagged pointers.
inline double node_event_key(const bake_node *node) {
  uintptr_t addr = reinterpret_cast<uintptr_t>(node) & 0x0000FFFFFFFFFFFFULL;
  return static_cast<double>(addr);
}

struct JsiFinalizerStats {
  uint64_t main_thread_hash = 0;
  std::atomic<uint32_t> total_finalized{0};
  std::atomic<uint32_t> same_thread_finalized{0};
  std::atomic<uint32_t> other_thread_finalized{0};
  std::atomic<uint64_t> last_finalizer_thread_hash{0};
};

struct JsiEnv {
  void *ctx = nullptr;
  void (*schedule_timeout)(void *ctx, uint32_t id, double delay_ms, uint8_t repeat) = nullptr;
  void (*cancel_timeout)(void *ctx, uint32_t id) = nullptr;
  void (*request_raf)(void *ctx, uint32_t id) = nullptr;
  void (*cancel_raf)(void *ctx, uint32_t id) = nullptr;
  double (*now_ms)(void *ctx) = nullptr;
  void (*console_log)(void *ctx, int level, const char *msg) = nullptr;
  void (*on_commit)(void *ctx, const bake_commit_stats &stats) = nullptr;
  void (*fetch_start)(void *ctx, uint32_t req_id, const char *url, const char *method,
                      const bake_jsi_value *headers, const char *body) = nullptr;
  void (*fetch_cancel)(void *ctx, uint32_t req_id) = nullptr;
  // Returns 1 if sync result populated in *out_sync_result, 2 if async promise (settled via settlePromise),
  // -1 if error written to *out_error.
  int (*invoke_module)(void *ctx, uint32_t req_id, const char *module_name, const char *method_name,
                       const bake_jsi_value *args, bake_jsi_value *out_sync_result, std::string *out_error) = nullptr;
  int (*invoke_view_command)(void *ctx, uint32_t req_id, double node_key, const char *view_name,
                             const char *cmd_name, const bake_jsi_value *args, bake_jsi_value *out_sync_result,
                             std::string *out_error) = nullptr;
  void (*set_screen_group)(void *ctx, const char *group) = nullptr;
  // Save the language the app chose (`setLocale`), or forget it when `tag` is empty.
  void (*save_locale)(void *ctx, const char *tag) = nullptr;
  const char *platform_os = "macos";
  // Synchronously load a lazy chunk (.hbc or .js) by relative chunk_id (e.g. "chunks/foo.hbc").
  // Returns 1 and sets *out_buf on success; returns -1 and sets *out_error on failure.
  int (*load_chunk)(void *ctx, const char *chunk_id,
                    std::shared_ptr<const facebook::jsi::Buffer> *out_buf,
                    std::string *out_error) = nullptr;
  // Called from a background Worker thread (coalesced) to ask the host to schedule
  // `drainWorkerEvents()` on the main (UI) thread.
  void (*wake_main)(void *ctx) = nullptr;
  // On-demand query for the BakeNative root viewport's top-left origin in OS window CSS px / dp.
  void (*root_window_origin)(void *ctx, float *out_x, float *out_y) = nullptr;
  // True from the moment the page is closed: its running code ends, and nothing that waits is started.
  const bool *closed = nullptr;
};

class JsiBridge {
public:
  JsiBridge(facebook::jsi::Runtime &rt, JsiDocHandle doc, JsiEnv env);
  ~JsiBridge();

  JsiBridge(const JsiBridge &) = delete;
  JsiBridge &operator=(const JsiBridge &) = delete;

  void install(float viewport_w, float viewport_h, float dpr = 1.0f);
  void updateViewport(float viewport_w, float viewport_h, float dpr = 1.0f);
  void setFontScale(float font_scale);
  void setLocale(const bake_app_locale &locale, const char *host_property, bool can_save);
  void setScreen(const char *screen);
  void setScreenGroup(const char *group);
  void setScreenParams(const bake_jsi_value *params);
  void setGlobal(const char *name, const bake_jsi_value *value);

  // Evaluate Hermes bytecode (.hbc) or JS source and drain microtasks.
  void evalBundle(const uint8_t *bytes, size_t len, const std::string &source_url);

  // Native -> JS event dispatch: calls __bnDispatch(key, type, payload, extra) + drainMicrotasks().
  // Returns bitmask: bit 0 (1) = handled, bit 1 (2) = preventDefault() called.
  int dispatchEvent(bake_node *node, const char *type, double payload, const bake_jsi_value *extra = nullptr,
                    const bake_jsi_key_event *key = nullptr);

  // Native -> JS host event: calls __bnHostEvent(name, value) + drainMicrotasks().
  void dispatchHostEvent(const char *name, const bake_jsi_value *payload);

  // Native -> JS zero-JSON binary stream chunk: allocates a Uint8Array backed by ArrayBuffer,
  // copies `bytes` once, and invokes globalThis.__bnStreamChunk(streamId, uint8Array).
  // Returns true if __bnStreamChunk was installed and handled the chunk; false otherwise.
  bool dispatchStreamChunk(uint32_t stream_id, const uint8_t *bytes, size_t len);

  // Host timer & rAF callbacks.
  void fireTimer(uint32_t id);
  void fireRaf(uint32_t id, double timestamp_ms);

  // Settle pending async fetch or native module/view promise.
  void settleFetch(uint32_t req_id, int status, const bake_jsi_value *headers,
                   const char *body_utf8, const char *error_utf8);
  void settlePromise(uint32_t req_id, bool ok, const bake_jsi_value *value, const char *error_utf8);

  // Drain queued Dedicated Worker -> main thread events (messages, errors, console logs).
  size_t drainWorkerEvents();

  std::shared_ptr<JsiFinalizerStats> finalizerStats() const { return finalizer_stats_; }

private:
  struct TimerEntry {
    std::shared_ptr<facebook::jsi::Function> fn;
    std::vector<facebook::jsi::Value> args;
    bool repeat = false;
  };
  struct PendingPromise {
    std::shared_ptr<facebook::jsi::Function> resolve;
    std::shared_ptr<facebook::jsi::Function> reject;
    bool module = false;
  };

  facebook::jsi::Object makeNodeHandle(bake_node *node, bool is_root);
  facebook::jsi::Object retainNodeHandle(bake_node *node);
  facebook::jsi::Object getOrCreateRootHandle();
  facebook::jsi::Object buildHydrationSubtree(bake_node *node);
  void ensureBakedIndex();
  // Runs the promise callbacks that wait, unless the page was closed.
  void drainMicrotasks();

  facebook::jsi::Runtime &rt_;
  JsiDocHandle doc_;
  const JsiStartsAtAnEnd *const starts_at_an_end_ = bake_jsi_core_starts_at_an_end(doc_.ctx);
  JsiEnv env_;
  bool hydration_taken_ = false;
  bool baked_index_built_ = false;
  struct ReleaseNode {
    void operator()(bake_node *node) const { bake_node_release_async(node); }
  };
  std::vector<std::unique_ptr<bake_node, ReleaseNode>> baked_nodes_;
  std::unordered_map<double, uint32_t> baked_key_to_idx_;
  std::unique_ptr<facebook::jsi::Object> root_handle_;
  uint32_t next_timer_id_ = 1;
  uint32_t next_raf_id_ = 1;
  std::unordered_map<uint32_t, TimerEntry> timers_;
  std::unordered_map<uint32_t, std::shared_ptr<facebook::jsi::Function>> rafs_;
  std::unordered_map<uint32_t, PendingPromise> pending_fetches_;
  std::unordered_map<uint32_t, PendingPromise> pending_promises_;
  std::unordered_set<std::string> evaluated_chunks_;
  std::shared_ptr<JsiFinalizerStats> finalizer_stats_;
  std::unique_ptr<WorkerManager> worker_manager_;
};

} // namespace bake

#endif // BAKE_JSI_H
