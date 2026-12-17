#include "pure_test_harness.h"
#include "bake_worker_core.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <deque>
#include <limits>
#include <string>
#include <thread>
#include <vector>

namespace wc = bake::worker_core;

BAKE_TEST(worker_chunk_id_validation) {
  // Valid IDs
  BAKE_CHECK(wc::isValidWorkerChunkId("worker.hbc"));
  BAKE_CHECK(wc::isValidWorkerChunkId("workers/sub-dir/my_worker.01.js"));
  BAKE_CHECK(wc::isValidWorkerChunkId("a"));
  BAKE_CHECK(wc::isValidWorkerChunkId("..."));
  BAKE_CHECK(wc::isValidWorkerChunkId(".hidden/file"));
  BAKE_CHECK(wc::isValidWorkerChunkId("a..b/c.d"));
  BAKE_CHECK(wc::isValidWorkerChunkId(std::string(256, 'a')));

  // Invalid: empty or > 256
  BAKE_CHECK(!wc::isValidWorkerChunkId(""));
  BAKE_CHECK(!wc::isValidWorkerChunkId(std::string(257, 'a')));

  // Invalid: leading, trailing, or double slashes
  BAKE_CHECK(!wc::isValidWorkerChunkId("/worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("worker.hbc/"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers//worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("/"));

  // Invalid: dot traversal segments
  BAKE_CHECK(!wc::isValidWorkerChunkId("."));
  BAKE_CHECK(!wc::isValidWorkerChunkId(".."));
  BAKE_CHECK(!wc::isValidWorkerChunkId("./worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("../worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/./worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/../worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/.."));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/."));

  // Invalid: disallowed characters
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/my worker.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/foo?bar=1"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/foo#hash"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("https://example.com/w.js"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers\\foo.hbc"));
  BAKE_CHECK(!wc::isValidWorkerChunkId("workers/foo%20.hbc"));
}

BAKE_TEST(worker_specifier_normalization) {
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("./worker.hbc"), "worker.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("./././workers/a.hbc"), "workers/a.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("bake://workers/foo.hbc"), "workers/foo.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("bake:///workers/foo.hbc"), "workers/foo.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("file:///workers/foo.hbc"), "workers/foo.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("///workers/foo.hbc"), "workers/foo.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("workers/foo.hbc?v=123"), "workers/foo.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("workers/foo.hbc#section"), "workers/foo.hbc");
  BAKE_CHECK_EQ(wc::normalizeWorkerSpecifier("./bake:////workers/a.js?x=1#y"), "workers/a.js");

  // Unknown schemes are preserved (and then rejected by isValidWorkerChunkId).
  std::string http_spec = wc::normalizeWorkerSpecifier("https://example.com/worker.js?t=1");
  BAKE_CHECK_EQ(http_spec, "https://example.com/worker.js");
  BAKE_CHECK(!wc::isValidWorkerChunkId(http_spec));

  std::string data_spec = wc::normalizeWorkerSpecifier("data:text/javascript,postMessage(1)");
  BAKE_CHECK(!wc::isValidWorkerChunkId(data_spec));
}

BAKE_TEST(worker_timer_delay_clamping) {
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(-100.0), 0.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(-0.0), 0.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(0.0), 0.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(std::numeric_limits<double>::quiet_NaN()), 0.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(std::numeric_limits<double>::infinity()), 0.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(-std::numeric_limits<double>::infinity()), 0.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(16.5), 16.5);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(wc::kMaxWorkerTimerDelayMs), 2147483647.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(wc::kMaxWorkerTimerDelayMs + 1.0), 2147483647.0);
  BAKE_CHECK_EQ(wc::clampWorkerTimerDelayMs(1e20), 2147483647.0);
}

BAKE_TEST(worker_crypto_helpers) {
  // Integer TypedArray tags
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Int8Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Uint8Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Uint8ClampedArray"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Int16Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Uint16Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Int32Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("Uint32Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("BigInt64Array"));
  BAKE_CHECK(wc::isWorkerIntegerTypedArrayTag("BigUint64Array"));

  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag("Float32Array"));
  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag("Float64Array"));
  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag("Float16Array"));
  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag("DataView"));
  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag("ArrayBuffer"));
  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag("uint8array"));
  BAKE_CHECK(!wc::isWorkerIntegerTypedArrayTag(""));

  // UUID v4 formatting: all zeros -> version 4 (40), variant 1 (80)
  const uint8_t zeros[16] = {0};
  BAKE_CHECK_EQ(wc::formatWorkerUuidV4(zeros), "00000000-0000-4000-8000-000000000000");

  // All 0xff -> version nibble masked to 4f, variant masked to bf
  const uint8_t ones[16] = {
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  BAKE_CHECK_EQ(wc::formatWorkerUuidV4(ones), "ffffffff-ffff-4fff-bfff-ffffffffffff");

  // Known mixed sequence
  const uint8_t seq[16] = {
      0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef,
      0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32, 0x10};
  std::string uuid = wc::formatWorkerUuidV4(seq);
  BAKE_CHECK_EQ(uuid.size(), static_cast<size_t>(36));
  BAKE_CHECK_EQ(uuid, "01234567-89ab-4def-bedc-ba9876543210");
  // Verify input was not mutated.
  BAKE_CHECK_EQ(seq[6], static_cast<uint8_t>(0xcd));
  BAKE_CHECK_EQ(seq[8], static_cast<uint8_t>(0xfe));
}

BAKE_TEST(coalescing_inbox_coalescing_and_shutdown) {
  int wake_count = 0;
  wc::CoalescingInbox<int> inbox([&]() { ++wake_count; });

  BAKE_CHECK(inbox.isAlive());
  BAKE_CHECK(inbox.push(1));
  BAKE_CHECK(inbox.push(2));
  BAKE_CHECK(inbox.push(3));
  BAKE_CHECK_EQ(wake_count, 1);

  auto batch1 = inbox.takeAll();
  BAKE_CHECK_EQ(batch1.size(), static_cast<size_t>(3));
  BAKE_CHECK_EQ(batch1[0], 1);
  BAKE_CHECK_EQ(batch1[1], 2);
  BAKE_CHECK_EQ(batch1[2], 3);

  // takeAll re-arms coalesced wakeup.
  BAKE_CHECK(inbox.push(4));
  BAKE_CHECK(inbox.push(5));
  BAKE_CHECK_EQ(wake_count, 2);

  // shutdown clears pending events and suppresses future pushes/wakes.
  inbox.shutdown();
  BAKE_CHECK(!inbox.isAlive());
  BAKE_CHECK(inbox.takeAll().empty());
  BAKE_CHECK(!inbox.push(6));
  BAKE_CHECK_EQ(wake_count, 2);
}

BAKE_TEST(coalescing_inbox_wakes_outside_lock) {
  // Calling takeAll() and isAlive() from inside wake_main proves the mutex is
  // NOT held when wake_main runs (otherwise std::mutex would deadlock).
  wc::CoalescingInbox<int> *inbox_ptr = nullptr;
  int drained_in_wake = 0;
  bool alive_in_wake = false;
  wc::CoalescingInbox<int> inbox([&]() {
    alive_in_wake = inbox_ptr->isAlive();
    auto items = inbox_ptr->takeAll();
    drained_in_wake += static_cast<int>(items.size());
  });
  inbox_ptr = &inbox;

  BAKE_CHECK(inbox.push(42));
  BAKE_CHECK(alive_in_wake);
  BAKE_CHECK_EQ(drained_in_wake, 1);
  BAKE_CHECK(inbox.takeAll().empty());

  // Because wake_main called takeAll(), coalescing is re-armed for the next push.
  BAKE_CHECK(inbox.push(99));
  BAKE_CHECK_EQ(drained_in_wake, 2);
}

BAKE_TEST(coalescing_inbox_multithreaded_stress) {
  constexpr int kThreads = 4;
  constexpr int kPerThread = 250;
  std::atomic<int> wakes{0};
  wc::CoalescingInbox<int> inbox([&]() { wakes.fetch_add(1, std::memory_order_relaxed); });

  std::vector<std::thread> producers;
  for (int t = 0; t < kThreads; ++t) {
    producers.emplace_back([&, t]() {
      for (int i = 0; i < kPerThread; ++i) {
        inbox.push(t * kPerThread + i);
      }
    });
  }

  int total_received = 0;
  int64_t sum = 0;
  for (auto &th : producers) {
    th.join();
  }
  auto batch = inbox.takeAll();
  for (int v : batch) {
    ++total_received;
    sum += v;
  }

  constexpr int kTotal = kThreads * kPerThread;
  constexpr int64_t kExpectedSum = static_cast<int64_t>(kTotal) * (kTotal - 1) / 2;
  BAKE_CHECK_EQ(total_received, kTotal);
  BAKE_CHECK_EQ(sum, kExpectedSum);
  BAKE_CHECK(wakes.load() >= 1);
}

BAKE_TEST(worker_mailbox_lifecycle_and_fifo) {
  wc::WorkerMailbox<int> mb;
  BAKE_CHECK(!mb.isStopping());
  BAKE_CHECK(!mb.shouldNotifyClosed());

  BAKE_CHECK(mb.post(10));
  BAKE_CHECK(mb.post(20));
  BAKE_CHECK(mb.post(30));

  std::deque<int> out;
  out.push_back(999); // verify existing contents are cleared on take
  BAKE_CHECK(mb.waitAndTakeMessages(std::nullopt, &out));
  BAKE_CHECK_EQ(out.size(), static_cast<size_t>(3));
  BAKE_CHECK_EQ(out[0], 10);
  BAKE_CHECK_EQ(out[1], 20);
  BAKE_CHECK_EQ(out[2], 30);

  // Deadline wakeup returns true with empty message queue.
  auto soon = std::chrono::steady_clock::now() + std::chrono::milliseconds(5);
  BAKE_CHECK(mb.waitAndTakeMessages(soon, &out));
  BAKE_CHECK(out.empty());

  // self.close() marks closed and notifies Closed.
  mb.markClosed();
  BAKE_CHECK(mb.isStopping());
  BAKE_CHECK(mb.shouldNotifyClosed());
  BAKE_CHECK(!mb.post(40));
  BAKE_CHECK(!mb.waitAndTakeMessages(std::nullopt, &out));

  // If host also terminates, shouldNotifyClosed() becomes false.
  mb.requestTerminate();
  BAKE_CHECK(mb.isStopping());
  BAKE_CHECK(!mb.shouldNotifyClosed());
}

BAKE_TEST(worker_mailbox_terminate_suppresses_closed_and_wakes) {
  wc::WorkerMailbox<std::string> mb;
  std::atomic<bool> waiter_exited{false};
  std::atomic<bool> wait_result{true};

  std::thread worker([&]() {
    std::deque<std::string> out;
    wait_result.store(mb.waitAndTakeMessages(std::nullopt, &out));
    waiter_exited.store(true);
  });

  std::this_thread::sleep_for(std::chrono::milliseconds(10));
  mb.requestTerminate();
  worker.join();

  BAKE_CHECK(waiter_exited.load());
  BAKE_CHECK(!wait_result.load());
  BAKE_CHECK(mb.isStopping());
  BAKE_CHECK(!mb.shouldNotifyClosed());
  BAKE_CHECK(!mb.post("ignored"));
  mb.markClosed();
  BAKE_CHECK(!mb.shouldNotifyClosed());
}

BAKE_TEST(worker_mailbox_multithreaded_post_wakeup) {
  wc::WorkerMailbox<int> mb;
  std::vector<int> received;

  std::thread consumer([&]() {
    std::deque<int> batch;
    while (mb.waitAndTakeMessages(std::nullopt, &batch)) {
      for (int v : batch) {
        received.push_back(v);
      }
      if (received.size() >= 5) {
        mb.markClosed();
      }
    }
  });

  for (int i = 1; i <= 5; ++i) {
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
    BAKE_CHECK(mb.post(i));
  }
  consumer.join();

  BAKE_CHECK_EQ(received.size(), static_cast<size_t>(5));
  for (int i = 0; i < 5; ++i) {
    BAKE_CHECK_EQ(received[static_cast<size_t>(i)], i + 1);
  }
  BAKE_CHECK(mb.shouldNotifyClosed());
}

BAKE_TEST(worker_timer_heap_ordering_and_cancel_purge) {
  using Clock = wc::WorkerTimerHeap::Clock;
  wc::WorkerTimerHeap heap;
  auto t0 = Clock::now();

  BAKE_CHECK(!heap.nextFireTime().has_value());

  uint32_t id1 = heap.allocateTimerId();
  uint32_t id2 = heap.allocateTimerId();
  uint32_t id3 = heap.allocateTimerId();
  BAKE_CHECK_EQ(id1, static_cast<uint32_t>(1));
  BAKE_CHECK_EQ(id2, static_cast<uint32_t>(2));
  BAKE_CHECK_EQ(id3, static_cast<uint32_t>(3));

  heap.schedule(id1, t0, 50.0, false);
  heap.schedule(id2, t0, 10.0, false);
  heap.schedule(id3, t0, 30.0, false);

  BAKE_CHECK(heap.isActive(id1));
  BAKE_CHECK(heap.isActive(id2));
  BAKE_CHECK(heap.isActive(id3));

  auto first = heap.nextFireTime();
  BAKE_CHECK(first.has_value());
  BAKE_CHECK(*first == t0 + std::chrono::milliseconds(10));

  // Cancel earliest timer -> nextFireTime purges it and exposes 30ms timer.
  heap.cancel(id2);
  BAKE_CHECK(!heap.isActive(id2));
  auto second = heap.nextFireTime();
  BAKE_CHECK(second.has_value());
  BAKE_CHECK(*second == t0 + std::chrono::milliseconds(30));

  // Cancel all remaining timers -> nextFireTime returns nullopt.
  heap.cancel(id3);
  heap.cancel(id1);
  BAKE_CHECK(!heap.nextFireTime().has_value());
}

BAKE_TEST(worker_timer_heap_snapshot_antistarvation_and_sibling_cancel) {
  using Clock = wc::WorkerTimerHeap::Clock;
  wc::WorkerTimerHeap heap;
  auto t0 = Clock::now();

  uint32_t interval_id = heap.allocateTimerId();
  uint32_t sibling_id = heap.allocateTimerId();
  uint32_t future_id = heap.allocateTimerId();

  heap.schedule(interval_id, t0, 0.0, /*repeat=*/true);
  heap.schedule(sibling_id, t0, 0.0, /*repeat=*/false);
  heap.schedule(future_id, t0, 100.0, /*repeat=*/false);

  // Snapshot due timers at t0: both 0ms timers are due, future_id is not.
  auto due = heap.takeDueTimers(t0);
  BAKE_CHECK_EQ(due.size(), static_cast<size_t>(2));
  BAKE_CHECK_EQ(due[0].id, interval_id);
  BAKE_CHECK_EQ(due[1].id, sibling_id);

  // Execute interval_id: it cancels sibling_id and re-arms itself at 0ms.
  BAKE_CHECK(heap.consumeDueTask(due[0]));
  BAKE_CHECK(heap.isActive(interval_id)); // repeating stays active
  heap.cancel(sibling_id);
  heap.rearmIfActive(interval_id, t0, 0.0);

  // Re-armed 0ms interval is in the heap for the NEXT turn, NOT in `due`.
  BAKE_CHECK_EQ(due.size(), static_cast<size_t>(2));

  // Sibling was cancelled during interval_id's callback -> consumeDueTask returns false.
  BAKE_CHECK(!heap.consumeDueTask(due[1]));

  // Next turn picks up the re-armed interval_id.
  auto next_due = heap.takeDueTimers(t0);
  BAKE_CHECK_EQ(next_due.size(), static_cast<size_t>(1));
  BAKE_CHECK_EQ(next_due[0].id, interval_id);

  // If callback cancels itself, rearmIfActive is a no-op.
  BAKE_CHECK(heap.consumeDueTask(next_due[0]));
  heap.cancel(interval_id);
  heap.rearmIfActive(interval_id, t0, 0.0);
  BAKE_CHECK(!heap.isActive(interval_id));

  // Only future_id remains.
  auto next_fire = heap.nextFireTime();
  BAKE_CHECK(next_fire.has_value());
  BAKE_CHECK(*next_fire == t0 + std::chrono::milliseconds(100));

  // clear() wipes everything.
  heap.clear();
  BAKE_CHECK(!heap.isActive(future_id));
  BAKE_CHECK(!heap.nextFireTime().has_value());
}
