#ifndef BAKE_WORKER_INTERNAL_H
#define BAKE_WORKER_INTERNAL_H

#include "bake_worker.h"
#include "bake_worker_core.h"

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

namespace facebook {
namespace hermes {
class HermesRuntime;
} // namespace hermes
} // namespace facebook

namespace bake {

enum class MainEventKind : uint8_t {
  Message = 0,
  Error,
  Console,
  Closed,
};

struct MainEvent {
  MainEventKind kind = MainEventKind::Message;
  uint32_t worker_id = 0;
  CloneGraph payload;
  int console_level = 0;
  std::string message;
  std::string filename;
};

struct MainInbox {
  explicit MainInbox(WorkerWakeMain wake_main = nullptr)
      : queue(std::move(wake_main)) {}

  bool push(MainEvent ev) {
    return queue.push(std::move(ev));
  }

  std::deque<MainEvent> takeAll() {
    return queue.takeAll();
  }

  void shutdown() {
    queue.shutdown();
  }

  worker_core::CoalescingInbox<MainEvent> queue;
};

class WorkerInstance {
public:
  WorkerInstance(
      uint32_t id,
      std::string source_url,
      std::string name,
      std::shared_ptr<const facebook::jsi::Buffer> script_buf,
      std::shared_ptr<MainInbox> inbox);
  ~WorkerInstance();

  WorkerInstance(const WorkerInstance &) = delete;
  WorkerInstance &operator=(const WorkerInstance &) = delete;

  void start();
  void postMessage(CloneGraph msg);
  void requestTerminate();
  void terminateAndJoin();
  bool isTerminated() const;

private:
  using Clock = worker_core::WorkerTimerHeap::Clock;

  struct TimerCallback {
    std::shared_ptr<facebook::jsi::Function> fn;
    std::vector<facebook::jsi::Value> args;
    bool repeat = false;
    double delay_ms = 0.0;
  };

  void emitError(facebook::hermes::HermesRuntime *rt, const std::string &msg);
  static double clampTimerDelayMs(
      facebook::jsi::Runtime &rt,
      const facebook::jsi::Value *args,
      size_t count);
  void installWorkerGlobals(facebook::hermes::HermesRuntime &rt);
  void run();

  uint32_t id_;
  std::string source_url_;
  std::string name_;
  std::shared_ptr<const facebook::jsi::Buffer> script_buf_;
  std::shared_ptr<MainInbox> inbox_;
  Clock::time_point start_time_;

  // Lock ordering invariant: rt_mu_ -> mailbox_ (internal mu_); MainInbox is a leaf.
  worker_core::WorkerMailbox<CloneGraph> mailbox_;

  std::mutex rt_mu_;
  facebook::hermes::HermesRuntime *raw_rt_ = nullptr;

  // Accessed solely on the worker thread.
  worker_core::WorkerTimerHeap timer_heap_;
  std::unordered_map<uint32_t, TimerCallback> timer_callbacks_;

  std::thread thread_;
};

namespace worker_detail {

std::string workerValueToLogString(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &v);

facebook::jsi::JSError makeWorkerTypeError(
    facebook::jsi::Runtime &rt,
    const std::string &msg);

facebook::jsi::JSError makeWorkerDOMException(
    facebook::jsi::Runtime &rt,
    const std::string &msg,
    const char *name);

void installWorkerUrlPrimitives(
    facebook::jsi::Runtime &rt,
    facebook::jsi::Object &bn);

void installWorkerCrypto(facebook::jsi::Runtime &rt);

std::string workerBootstrapSource();

} // namespace worker_detail

} // namespace bake

#endif // BAKE_WORKER_INTERNAL_H
