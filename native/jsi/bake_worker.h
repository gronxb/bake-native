#ifndef BAKE_WORKER_H
#define BAKE_WORKER_H

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>

#include <jsi/jsi.h>

#include "bake_clone.h"

namespace bake {

/// Callback used on the main thread to load a worker bundle (.hbc or .js) by relative chunk id.
using WorkerChunkLoader = std::function<int(
    const char *chunk_id,
    std::shared_ptr<const facebook::jsi::Buffer> *out_buf,
    std::string *out_error)>;

/// Callback invoked from a worker thread (coalesced) to ask the host to schedule
/// `drainWorkerEvents()` on the main (UI) thread.
using WorkerWakeMain = std::function<void()>;

/// Callback invoked on the main thread to forward worker `console.*` output to the host logger.
using WorkerConsoleSink = std::function<void(int level, const char *msg)>;

struct WorkerManagerConfig {
  WorkerChunkLoader load_chunk;
  WorkerWakeMain wake_main;
  WorkerConsoleSink console_log;
  const bool *closed = nullptr; // The page is closed: a worker's message no longer reaches it.
};

struct MainInbox;
class WorkerInstance;

/// Owns all Dedicated Workers spawned by a single main `JsiBridge` runtime.
/// All public methods MUST be called on the main (UI) thread that owns the main `jsi::Runtime`.
class WorkerManager {
public:
  explicit WorkerManager(WorkerManagerConfig cfg);
  ~WorkerManager();

  WorkerManager(const WorkerManager &) = delete;
  WorkerManager &operator=(const WorkerManager &) = delete;

  /// Installs the standard Web `Worker` constructor on `rt.global()`.
  void install(facebook::jsi::Runtime &rt);

  /// Drains all queued worker -> main events (messages, errors, console logs),
  /// dispatches them into `rt`, and drains microtasks.
  /// Returns the number of events processed.
  size_t drainEvents(facebook::jsi::Runtime &rt);

  /// Terminates and joins all active workers. Called automatically on destruction.
  void terminateAll();

  /// Number of currently live (non-terminated) workers.
  size_t activeCount() const;

private:
  struct MainWorkerEntry {
    std::shared_ptr<WorkerInstance> instance;
    std::shared_ptr<facebook::jsi::Object> js_worker;
  };

  uint32_t spawnWorker(
      facebook::jsi::Runtime &rt,
      const std::string &specifier,
      const std::string &name,
      const facebook::jsi::Object &js_worker_obj);

  void postToWorker(
      facebook::jsi::Runtime &rt,
      uint32_t worker_id,
      const facebook::jsi::Value &message,
      const facebook::jsi::Value *transfer);

  void terminateWorker(uint32_t worker_id);

  WorkerManagerConfig cfg_;
  std::shared_ptr<MainInbox> inbox_;
  uint32_t next_worker_id_ = 1;
  std::unordered_map<uint32_t, MainWorkerEntry> workers_;
};

} // namespace bake

#endif // BAKE_WORKER_H
