#ifndef BAKE_WORKER_CORE_H
#define BAKE_WORKER_CORE_H

#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <mutex>
#include <optional>
#include <queue>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

namespace bake::worker_core {

/// WebIDL 32-bit signed integer timer limit (2147483647 ms).
inline constexpr double kMaxWorkerTimerDelayMs = 2147483647.0;

/// Returns true iff `id` is a safe, relative worker chunk path (<= 256 chars,
/// no leading/trailing/empty segments, no "." or "..", alphanumeric/._- only).
bool isValidWorkerChunkId(const std::string &id);

/// Normalizes a Web Worker script specifier into a relative chunk id by stripping
/// leading "./", "bake://" / "file://" schemes, leading "/", and "?..." / "#...".
std::string normalizeWorkerSpecifier(const std::string &raw);

/// Clamps a timer delay in milliseconds to [0, kMaxWorkerTimerDelayMs];
/// NaN, +/-Inf, and negative values clamp to 0.0.
double clampWorkerTimerDelayMs(double raw);

/// Returns true iff `tag` is an integer TypedArray Symbol.toStringTag name
/// accepted by Web Crypto `getRandomValues`.
bool isWorkerIntegerTypedArrayTag(const std::string &tag);

/// Formats 16 random bytes as an RFC 4122 version 4, variant 1 lowercase UUID string.
std::string formatWorkerUuidV4(const uint8_t random_bytes[16]);

/// Thread-safe coalescing event queue (worker threads -> main thread).
/// Coalesces wake notifications so `wake_main` fires once per non-empty batch,
/// and invokes `wake_main` strictly AFTER releasing the internal mutex to prevent
/// lock-order inversion.
template <typename Event>
class CoalescingInbox {
public:
  explicit CoalescingInbox(std::function<void()> wake_main = nullptr)
      : wake_main_(std::move(wake_main)) {}

  CoalescingInbox(const CoalescingInbox &) = delete;
  CoalescingInbox &operator=(const CoalescingInbox &) = delete;

  /// Enqueues `ev`. Returns false if the inbox has been shut down.
  bool push(Event ev) {
    bool should_wake = false;
    {
      std::lock_guard<std::mutex> lk(mu_);
      if (!alive_) return false;
      events_.push_back(std::move(ev));
      if (!notified_) {
        notified_ = true;
        should_wake = true;
      }
    }
    if (should_wake && wake_main_) {
      wake_main_();
    }
    return true;
  }

  /// Atomically takes all pending events and re-arms coalesced wakeups.
  std::deque<Event> takeAll() {
    std::deque<Event> batch;
    {
      std::lock_guard<std::mutex> lk(mu_);
      batch.swap(events_);
      notified_ = false;
    }
    return batch;
  }

  /// Marks the inbox dead, discards pending events, and suppresses future pushes/wakes.
  void shutdown() {
    std::lock_guard<std::mutex> lk(mu_);
    alive_ = false;
    events_.clear();
    notified_ = false;
  }

  bool isAlive() const {
    std::lock_guard<std::mutex> lk(mu_);
    return alive_;
  }

private:
  mutable std::mutex mu_;
  std::deque<Event> events_;
  bool alive_ = true;
  bool notified_ = false;
  const std::function<void()> wake_main_;
};

/// Thread-safe worker incoming message mailbox and termination/close state machine.
template <typename Message>
class WorkerMailbox {
public:
  WorkerMailbox() = default;
  WorkerMailbox(const WorkerMailbox &) = delete;
  WorkerMailbox &operator=(const WorkerMailbox &) = delete;

  /// Enqueues an incoming message if the worker is not stopping.
  bool post(Message msg) {
    {
      std::lock_guard<std::mutex> lk(mu_);
      if (terminated_ || closed_) return false;
      incoming_.push_back(std::move(msg));
    }
    cv_.notify_one();
    return true;
  }

  /// Marks the worker as host-terminated and wakes the event loop.
  void requestTerminate() {
    {
      std::lock_guard<std::mutex> lk(mu_);
      terminated_ = true;
    }
    cv_.notify_one();
  }

  /// Marks the worker as self-closed (`self.close()`) and wakes the event loop.
  void markClosed() {
    {
      std::lock_guard<std::mutex> lk(mu_);
      closed_ = true;
    }
    cv_.notify_one();
  }

  bool isStopping() const {
    std::lock_guard<std::mutex> lk(mu_);
    return terminated_ || closed_;
  }

  /// True iff the worker closed itself via `self.close()` without host `terminate()`.
  bool shouldNotifyClosed() const {
    std::lock_guard<std::mutex> lk(mu_);
    return closed_ && !terminated_;
  }

  /// Waits for either incoming messages, `next_deadline` (if present), or stop.
  /// Returns false if the worker is stopping; otherwise populates `*out_messages`
  /// (which may be empty on timer deadline wakeup) and returns true.
  bool waitAndTakeMessages(
      const std::optional<std::chrono::steady_clock::time_point> &next_deadline,
      std::deque<Message> *out_messages) {
    std::unique_lock<std::mutex> lk(mu_);
    if (terminated_ || closed_) return false;

    if (incoming_.empty()) {
      auto wake_pred = [this]() { return terminated_ || closed_ || !incoming_.empty(); };
      if (!next_deadline.has_value()) {
        cv_.wait(lk, wake_pred);
      } else {
        cv_.wait_until(lk, *next_deadline, wake_pred);
      }
    }
    if (terminated_ || closed_) return false;

    if (out_messages != nullptr) {
      out_messages->clear();
      if (!incoming_.empty()) {
        out_messages->swap(incoming_);
      }
    }
    return true;
  }

private:
  mutable std::mutex mu_;
  std::condition_variable cv_;
  std::deque<Message> incoming_;
  bool terminated_ = false;
  bool closed_ = false;
};

/// Single-threaded min-heap scheduler for worker `setTimeout` / `setInterval`.
class WorkerTimerHeap {
public:
  using Clock = std::chrono::steady_clock;

  struct TimerTask {
    uint32_t id = 0;
    Clock::time_point fire_at;
    double delay_ms = 0.0;
    bool repeat = false;
  };

  /// Allocates a non-zero timer id (starts at 1, skips 0 on wrap-around).
  uint32_t allocateTimerId();

  /// Schedules `id` to fire at `now + delay_ms` and records it as active.
  void schedule(uint32_t id, Clock::time_point now, double delay_ms, bool repeat);

  /// Cancels `id` (lazy deletion from heap).
  void cancel(uint32_t id);

  bool isActive(uint32_t id) const;

  /// Purges cancelled tasks at the top of the heap and returns the earliest
  /// active fire time, or `std::nullopt` if no active timers remain.
  std::optional<Clock::time_point> nextFireTime();

  /// Snapshots all tasks due at or before `now` so repeating 0ms timers
  /// re-armed during execution run on the next event-loop turn.
  std::vector<TimerTask> takeDueTimers(Clock::time_point now);

  /// Validates that `task.id` is still active; erases one-shot timers from
  /// the active set. Returns true iff the task should execute.
  bool consumeDueTask(const TimerTask &task);

  /// Re-arms a repeating timer only if it is still active after its callback ran.
  void rearmIfActive(uint32_t id, Clock::time_point now, double delay_ms);

  /// Discards all scheduled and active timers.
  void clear();

private:
  struct TimerCompare {
    bool operator()(const TimerTask &a, const TimerTask &b) const {
      if (a.fire_at != b.fire_at) {
        return a.fire_at > b.fire_at;
      }
      return a.id > b.id;
    }
  };

  uint32_t next_timer_id_ = 1;
  std::priority_queue<TimerTask, std::vector<TimerTask>, TimerCompare> heap_;
  std::unordered_set<uint32_t> active_ids_;
};

} // namespace bake::worker_core

#endif // BAKE_WORKER_CORE_H
