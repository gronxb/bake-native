#include "bake_worker_internal.h"
#include "bake_console_format.h"

#include <chrono>
#include <cmath>
#include <deque>
#include <exception>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <hermes/Public/GCConfig.h>
#include <hermes/Public/RuntimeConfig.h>
#include <hermes/hermes.h>

namespace bake {

namespace jsi = facebook::jsi;

namespace {

// 1 MiB initial heap + aggressive unused page release + compact register stack
// keeps idle and light workers very small while still scaling up on demand.
constexpr ::hermes::vm::gcheapsize_t kWorkerInitHeapBytes = 1u << 20;
constexpr unsigned kWorkerMaxNumRegisters = 32u * 1024u;

} // namespace

WorkerInstance::WorkerInstance(
    uint32_t id,
    std::string source_url,
    std::string name,
    std::shared_ptr<const jsi::Buffer> script_buf,
    std::shared_ptr<MainInbox> inbox)
    : id_(id),
      source_url_(std::move(source_url)),
      name_(std::move(name)),
      script_buf_(std::move(script_buf)),
      inbox_(std::move(inbox)),
      start_time_(Clock::now()) {}

WorkerInstance::~WorkerInstance() {
  terminateAndJoin();
}

void WorkerInstance::start() {
  thread_ = std::thread([this]() { run(); });
}

void WorkerInstance::postMessage(CloneGraph msg) {
  mailbox_.post(std::move(msg));
}

void WorkerInstance::requestTerminate() {
  // Lock ordering: never nest rt_mu_ inside mailbox_'s internal mutex.
  mailbox_.requestTerminate();
  {
    std::lock_guard<std::mutex> rlk(rt_mu_);
    if (raw_rt_) {
      raw_rt_->asyncTriggerTimeout();
    }
  }
}

void WorkerInstance::terminateAndJoin() {
  requestTerminate();
  if (thread_.joinable()) {
    thread_.join();
  }
}

bool WorkerInstance::isTerminated() const {
  return mailbox_.isStopping();
}

void WorkerInstance::emitError(facebook::hermes::HermesRuntime *rt, const std::string &msg) {
  if (isTerminated()) return;
  if (rt) {
    try {
      jsi::Value fnVal = rt->global().getProperty(*rt, "__bnWorkerDispatchError");
      if (fnVal.isObject() && fnVal.getObject(*rt).isFunction(*rt)) {
        jsi::Value prevented = fnVal.getObject(*rt).getFunction(*rt).call(
            *rt, jsi::String::createFromUtf8(*rt, msg), jsi::String::createFromUtf8(*rt, source_url_));
        if (prevented.isBool() && prevented.getBool()) {
          return;
        }
      }
    } catch (...) {
      // Fall through to report error to main thread.
    }
  }
  MainEvent ev;
  ev.kind = MainEventKind::Error;
  ev.worker_id = id_;
  ev.message = msg;
  ev.filename = source_url_;
  inbox_->push(std::move(ev));
}

double WorkerInstance::clampTimerDelayMs(jsi::Runtime &r, const jsi::Value *args, size_t count) {
  if (count < 2 || args[1].isUndefined()) return 0.0;
  double delay = 0.0;
  if (args[1].isNumber()) {
    delay = args[1].getNumber();
  } else {
    try {
      jsi::Function numFn = r.global().getPropertyAsFunction(r, "Number");
      jsi::Value coerced = numFn.call(r, args[1]);
      if (coerced.isNumber()) delay = coerced.getNumber();
    } catch (...) {
      delay = 0.0;
    }
  }
  return worker_core::clampWorkerTimerDelayMs(delay);
}

void WorkerInstance::installWorkerGlobals(facebook::hermes::HermesRuntime &rt) {
  jsi::Object global = rt.global();

  global.setProperty(rt, "name", jsi::String::createFromUtf8(rt, name_));

  // self.postMessage(message, transfer?)
  global.setProperty(
      rt,
      "postMessage",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "postMessage"),
          2,
          [this](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) {
              throw worker_detail::makeWorkerTypeError(
                  r, "Failed to execute 'postMessage': 1 argument required.");
            }
            const jsi::Value *transfer = (count >= 2 && !args[1].isUndefined()) ? &args[1] : nullptr;
            CloneGraph payload = structuredCloneSerialize(r, args[0], transfer);
            MainEvent ev;
            ev.kind = MainEventKind::Message;
            ev.worker_id = id_;
            ev.payload = std::move(payload);
            inbox_->push(std::move(ev));
            return jsi::Value::undefined();
          }));

  // self.close()
  global.setProperty(
      rt,
      "close",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "close"),
          0,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            mailbox_.markClosed();
            return jsi::Value::undefined();
          }));

  // console.{log,info,warn,error,debug}
  jsi::Object consoleObj(rt);
  auto makeLog = [this, &rt](const char *name, int level) {
    return jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, name),
        1,
        [this, level](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          std::string msg;
          for (size_t i = 0; i < count; ++i) {
            if (i > 0) msg.push_back(' ');
            msg += consoleArgText(r, args[i], worker_detail::workerValueToLogString);
          }
          MainEvent ev;
          ev.kind = MainEventKind::Console;
          ev.worker_id = id_;
          ev.console_level = level;
          ev.message = std::move(msg);
          inbox_->push(std::move(ev));
          return jsi::Value::undefined();
        });
  };
  consoleObj.setProperty(rt, "log", makeLog("log", 0));
  consoleObj.setProperty(rt, "debug", makeLog("debug", 0));
  consoleObj.setProperty(rt, "info", makeLog("info", 0));
  consoleObj.setProperty(rt, "warn", makeLog("warn", 1));
  consoleObj.setProperty(rt, "error", makeLog("error", 2));
  global.setProperty(rt, "console", std::move(consoleObj));
  installConsoleFormat(rt);

  // performance.now()
  jsi::Object perf(rt);
  perf.setProperty(
      rt,
      "now",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "now"),
          0,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            auto elapsed = std::chrono::duration<double, std::milli>(Clock::now() - start_time_).count();
            return jsi::Value(elapsed);
          }));
  global.setProperty(rt, "performance", std::move(perf));

  // Internal error reporter used by worker dispatchEvent on uncaught listener errors.
  global.setProperty(
      rt,
      "__bnWorkerReportError",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "__bnWorkerReportError"),
          1,
          [this, &rt](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string msg =
                (count >= 1) ? worker_detail::workerValueToLogString(r, args[0]) : "Worker error";
            emitError(&rt, msg);
            return jsi::Value::undefined();
          }));

  // Timers (worker-local min-heap)
  auto makeTimer = [this, &rt](const char *name, bool repeat) {
    return jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, name),
        2,
        [this, repeat](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          if (count < 1 || !args[0].isObject() || !args[0].getObject(r).isFunction(r)) {
            return jsi::Value(0);
          }
          double delay = clampTimerDelayMs(r, args, count);
          uint32_t tid = timer_heap_.allocateTimerId();
          TimerCallback cb;
          cb.fn = std::make_shared<jsi::Function>(args[0].getObject(r).getFunction(r));
          cb.repeat = repeat;
          cb.delay_ms = delay;
          if (count > 2) {
            cb.args.reserve(count - 2);
            for (size_t i = 2; i < count; ++i) {
              cb.args.emplace_back(r, args[i]);
            }
          }
          timer_callbacks_.emplace(tid, std::move(cb));
          timer_heap_.schedule(tid, Clock::now(), delay, repeat);
          return jsi::Value(static_cast<double>(tid));
        });
  };
  auto clearTimer = jsi::Function::createFromHostFunction(
      rt,
      jsi::PropNameID::forAscii(rt, "clearTimeout"),
      1,
      [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count >= 1 && args[0].isNumber()) {
          double n = args[0].getNumber();
          if (std::isfinite(n) && n >= 0.0 && n <= 4294967295.0) {
            uint32_t tid = static_cast<uint32_t>(n);
            timer_heap_.cancel(tid);
            timer_callbacks_.erase(tid);
          }
        }
        return jsi::Value::undefined();
      });
  global.setProperty(rt, "setTimeout", makeTimer("setTimeout", false));
  global.setProperty(rt, "setInterval", makeTimer("setInterval", true));
  global.setProperty(rt, "clearTimeout", jsi::Value(rt, clearTimer));
  global.setProperty(rt, "clearInterval", std::move(clearTimer));

  // crypto & URL primitives
  worker_detail::installWorkerCrypto(rt);
  jsi::Object urlApi(rt);
  worker_detail::installWorkerUrlPrimitives(rt, urlApi);
  global.setProperty(rt, "__bnWorkerUrl", std::move(urlApi));

  // Bootstrap EventTarget / DOMException / URL / URLSearchParams / self
  std::string boot = worker_detail::workerBootstrapSource();
  rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(boot)), "bake-worker-bootstrap.js");
  rt.drainMicrotasks();
}

void WorkerInstance::run() {
  auto gc_cfg = ::hermes::vm::GCConfig::Builder()
                    .withInitHeapSize(kWorkerInitHeapBytes)
                    .withShouldReleaseUnused(::hermes::vm::kReleaseUnusedYoungOnFull)
                    .withName("bake-worker")
                    .build();
  auto rt_cfg = ::hermes::vm::RuntimeConfig::Builder()
                    .withGCConfig(gc_cfg)
                    .withMaxNumRegisters(kWorkerMaxNumRegisters)
                    .withMicrotaskQueue(true)
                    .withAsyncBreakCheckInEval(true)
                    .withIntl(true)
                    .build();

  std::unique_ptr<facebook::hermes::HermesRuntime> rt = facebook::hermes::makeHermesRuntime(rt_cfg);
  {
    std::lock_guard<std::mutex> rlk(rt_mu_);
    raw_rt_ = rt.get();
    if (isTerminated()) {
      raw_rt_->asyncTriggerTimeout();
    }
  }

  try {
    installWorkerGlobals(*rt);
    if (!isTerminated() && script_buf_) {
      rt->evaluateJavaScript(script_buf_, source_url_);
      rt->drainMicrotasks();
    }
  } catch (const std::exception &e) {
    emitError(rt.get(), e.what());
  } catch (...) {
    emitError(rt.get(), "Unknown worker startup exception");
  }

  // Event loop
  while (true) {
    if (mailbox_.isStopping()) break;

    auto next_deadline = timer_heap_.nextFireTime();
    std::deque<CloneGraph> messages;
    if (!mailbox_.waitAndTakeMessages(next_deadline, &messages)) {
      break;
    }

    // 1. Deliver incoming messages in FIFO order.
    for (const auto &msg : messages) {
      if (isTerminated()) break;
      try {
        jsi::Value val = structuredCloneDeserialize(*rt, msg);
        jsi::Value dispatchVal = rt->global().getProperty(*rt, "__bnWorkerDispatchMessage");
        if (dispatchVal.isObject() && dispatchVal.getObject(*rt).isFunction(*rt)) {
          dispatchVal.getObject(*rt).getFunction(*rt).call(*rt, val);
        }
        rt->drainMicrotasks();
      } catch (const std::exception &e) {
        emitError(rt.get(), e.what());
      } catch (...) {
        emitError(rt.get(), "Unknown worker message exception");
      }
    }

    // 2. Snapshot due timers before executing so 0ms setInterval reschedules run on the next turn
    //    and never starve incoming messages.
    auto due_timers = timer_heap_.takeDueTimers(Clock::now());
    for (const auto &top : due_timers) {
      if (isTerminated()) break;
      if (!timer_heap_.consumeDueTask(top)) continue;
      auto it = timer_callbacks_.find(top.id);
      if (it == timer_callbacks_.end()) continue;

      auto fn = it->second.fn;
      bool repeat = it->second.repeat;
      double delay_ms = it->second.delay_ms;
      std::vector<jsi::Value> call_args;
      call_args.reserve(it->second.args.size());
      for (const auto &a : it->second.args) {
        call_args.emplace_back(*rt, a);
      }
      if (!repeat) {
        timer_callbacks_.erase(it);
      }

      try {
        if (call_args.empty()) {
          fn->call(*rt);
        } else {
          fn->call(*rt, static_cast<const jsi::Value *>(call_args.data()), call_args.size());
        }
        rt->drainMicrotasks();
      } catch (const std::exception &e) {
        emitError(rt.get(), e.what());
      } catch (...) {
        emitError(rt.get(), "Unknown worker timer exception");
      }

      // Re-arm repeating timer only if callback did not cancel it.
      if (repeat && !isTerminated()) {
        timer_heap_.rearmIfActive(top.id, Clock::now(), delay_ms);
      }
    }
  }

  bool notify_closed = mailbox_.shouldNotifyClosed();

  // Release JS references before destroying HermesRuntime.
  timer_callbacks_.clear();
  timer_heap_.clear();
  {
    std::lock_guard<std::mutex> rlk(rt_mu_);
    raw_rt_ = nullptr;
  }
  rt.reset();

  if (notify_closed) {
    MainEvent ev;
    ev.kind = MainEventKind::Closed;
    ev.worker_id = id_;
    inbox_->push(std::move(ev));
  }
}

} // namespace bake
