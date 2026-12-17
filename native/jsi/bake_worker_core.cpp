#include "bake_worker_core.h"

#include <cmath>
#include <cstdio>
#include <cstring>

namespace bake::worker_core {

bool isValidWorkerChunkId(const std::string &id) {
  if (id.empty() || id.size() > 256) return false;
  if (id[0] == '/' || id.back() == '/') return false;
  size_t seg_start = 0;
  for (size_t i = 0; i <= id.size(); ++i) {
    if (i == id.size() || id[i] == '/') {
      size_t seg_len = i - seg_start;
      if (seg_len == 0) return false;
      if ((seg_len == 1 && id[seg_start] == '.') ||
          (seg_len == 2 && id[seg_start] == '.' && id[seg_start + 1] == '.')) {
        return false;
      }
      seg_start = i + 1;
    } else {
      unsigned char ch = static_cast<unsigned char>(id[i]);
      bool ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-';
      if (!ok) return false;
    }
  }
  return true;
}

std::string normalizeWorkerSpecifier(const std::string &raw) {
  std::string s = raw;
  // Strip leading "./"
  while (s.size() >= 2 && s[0] == '.' && s[1] == '/') {
    s.erase(0, 2);
  }
  // If passed a bundle-relative URL like "bake://workers/foo.hbc" or "file:///workers/foo.hbc"
  auto scheme_pos = s.find("://");
  if (scheme_pos != std::string::npos) {
    std::string scheme = s.substr(0, scheme_pos);
    if (scheme == "bake" || scheme == "file") {
      s = s.substr(scheme_pos + 3);
    }
  }
  while (!s.empty() && s[0] == '/') {
    s.erase(0, 1);
  }
  // Drop query / hash if present
  auto q = s.find_first_of("?#");
  if (q != std::string::npos) {
    s.resize(q);
  }
  return s;
}

double clampWorkerTimerDelayMs(double raw) {
  if (!std::isfinite(raw) || raw <= 0.0) return 0.0;
  if (raw > kMaxWorkerTimerDelayMs) return kMaxWorkerTimerDelayMs;
  return raw;
}

bool isWorkerIntegerTypedArrayTag(const std::string &tag) {
  return tag == "Int8Array" || tag == "Uint8Array" || tag == "Uint8ClampedArray" ||
         tag == "Int16Array" || tag == "Uint16Array" || tag == "Int32Array" ||
         tag == "Uint32Array" || tag == "BigInt64Array" || tag == "BigUint64Array";
}

std::string formatWorkerUuidV4(const uint8_t random_bytes[16]) {
  uint8_t b[16];
  std::memcpy(b, random_bytes, sizeof(b));
  b[6] = static_cast<uint8_t>((b[6] & 0x0f) | 0x40);
  b[8] = static_cast<uint8_t>((b[8] & 0x3f) | 0x80);
  char out[37];
  std::snprintf(
      out,
      sizeof(out),
      "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
      b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
      b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
  return std::string(out, 36);
}

uint32_t WorkerTimerHeap::allocateTimerId() {
  if (next_timer_id_ == 0) {
    next_timer_id_ = 1;
  }
  return next_timer_id_++;
}

void WorkerTimerHeap::schedule(
    uint32_t id,
    Clock::time_point now,
    double delay_ms,
    bool repeat) {
  double clamped = clampWorkerTimerDelayMs(delay_ms);
  active_ids_.insert(id);
  TimerTask task;
  task.id = id;
  task.delay_ms = clamped;
  task.repeat = repeat;
  task.fire_at = now + std::chrono::microseconds(static_cast<int64_t>(clamped * 1000.0));
  heap_.push(task);
}

void WorkerTimerHeap::cancel(uint32_t id) {
  active_ids_.erase(id);
}

bool WorkerTimerHeap::isActive(uint32_t id) const {
  return active_ids_.find(id) != active_ids_.end();
}

std::optional<WorkerTimerHeap::Clock::time_point> WorkerTimerHeap::nextFireTime() {
  while (!heap_.empty() && active_ids_.find(heap_.top().id) == active_ids_.end()) {
    heap_.pop();
  }
  if (heap_.empty()) {
    return std::nullopt;
  }
  return heap_.top().fire_at;
}

std::vector<WorkerTimerHeap::TimerTask> WorkerTimerHeap::takeDueTimers(Clock::time_point now) {
  std::vector<TimerTask> due;
  while (!heap_.empty() && heap_.top().fire_at <= now) {
    TimerTask top = heap_.top();
    heap_.pop();
    if (active_ids_.find(top.id) != active_ids_.end()) {
      due.push_back(top);
    }
  }
  return due;
}

bool WorkerTimerHeap::consumeDueTask(const TimerTask &task) {
  auto it = active_ids_.find(task.id);
  if (it == active_ids_.end()) {
    return false;
  }
  if (!task.repeat) {
    active_ids_.erase(it);
  }
  return true;
}

void WorkerTimerHeap::rearmIfActive(uint32_t id, Clock::time_point now, double delay_ms) {
  if (active_ids_.find(id) == active_ids_.end()) {
    return;
  }
  double clamped = clampWorkerTimerDelayMs(delay_ms);
  TimerTask next;
  next.id = id;
  next.repeat = true;
  next.delay_ms = clamped;
  next.fire_at = now + std::chrono::microseconds(static_cast<int64_t>(clamped * 1000.0));
  heap_.push(next);
}

void WorkerTimerHeap::clear() {
  active_ids_.clear();
  heap_ = std::priority_queue<TimerTask, std::vector<TimerTask>, TimerCompare>();
}

} // namespace bake::worker_core
