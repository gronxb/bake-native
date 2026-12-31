#include "bake_worker_internal.h"

#include <exception>
#include <memory>
#include <string>
#include <utility>

namespace bake {

namespace jsi = facebook::jsi;

WorkerManager::WorkerManager(WorkerManagerConfig cfg)
    : cfg_(std::move(cfg)), inbox_(std::make_shared<MainInbox>(cfg_.wake_main)) {}

WorkerManager::~WorkerManager() {
  terminateAll();
}

void WorkerManager::terminateAll() {
  if (inbox_) {
    inbox_->shutdown();
  }
  // Request termination on all workers concurrently first so multi-worker teardown runs in parallel.
  for (auto &kv : workers_) {
    if (kv.second.instance) {
      kv.second.instance->requestTerminate();
    }
  }
  for (auto &kv : workers_) {
    if (kv.second.instance) {
      kv.second.instance->terminateAndJoin();
    }
  }
  workers_.clear();
}

size_t WorkerManager::activeCount() const {
  return workers_.size();
}

uint32_t WorkerManager::spawnWorker(
    jsi::Runtime &rt,
    const std::string &specifier,
    const std::string &name,
    const jsi::Object &js_worker_obj) {
  std::string norm = worker_core::normalizeWorkerSpecifier(specifier);
  if (!worker_core::isValidWorkerChunkId(norm)) {
    throw worker_detail::makeWorkerDOMException(
        rt,
        "Failed to construct 'Worker': Invalid worker script specifier '" + specifier + "'.",
        "SyntaxError");
  }

  uint32_t id = next_worker_id_++;
  auto js_ref = std::make_shared<jsi::Object>(jsi::Value(rt, js_worker_obj).getObject(rt));

  std::shared_ptr<const jsi::Buffer> buf;
  std::string err;
  int rc = cfg_.load_chunk ? cfg_.load_chunk(norm.c_str(), &buf, &err) : -1;
  if (rc <= 0 || !buf) {
    // Match Web Worker behavior: report load failure asynchronously via worker.onerror.
    MainWorkerEntry entry;
    entry.js_worker = std::move(js_ref);
    workers_.emplace(id, std::move(entry));

    MainEvent ev;
    ev.kind = MainEventKind::Error;
    ev.worker_id = id;
    ev.filename = norm;
    ev.message = err.empty() ? ("Failed to load worker script: " + norm) : err;
    inbox_->push(std::move(ev));

    // Queue Closed right behind Error so workers_[id] and its JS root are released after onerror fires.
    MainEvent close_ev;
    close_ev.kind = MainEventKind::Closed;
    close_ev.worker_id = id;
    inbox_->push(std::move(close_ev));
    return id;
  }

  auto inst = std::make_shared<WorkerInstance>(id, norm, name, std::move(buf), inbox_);
  MainWorkerEntry entry;
  entry.instance = inst;
  entry.js_worker = std::move(js_ref);
  workers_.emplace(id, std::move(entry));
  inst->start();
  return id;
}

void WorkerManager::postToWorker(
    jsi::Runtime &rt,
    uint32_t worker_id,
    const jsi::Value &message,
    const jsi::Value *transfer) {
  // Always validate & serialize (and detach transfers) even if worker is already terminated,
  // matching the HTML Worker.prototype.postMessage spec.
  CloneGraph payload = structuredCloneSerialize(rt, message, transfer);
  auto it = workers_.find(worker_id);
  if (it != workers_.end() && it->second.instance) {
    it->second.instance->postMessage(std::move(payload));
  }
}

void WorkerManager::terminateWorker(uint32_t worker_id) {
  auto it = workers_.find(worker_id);
  if (it == workers_.end()) return;
  auto inst = std::move(it->second.instance);
  workers_.erase(it);
  if (inst) {
    inst->terminateAndJoin();
  }
}

void WorkerManager::install(jsi::Runtime &rt) {
  jsi::Object global = rt.global();

  // Internal C++ hooks consumed by the JS Worker class wrapper (deleted right after install).
  jsi::Object internal(rt);
  internal.setProperty(
      rt,
      "spawn",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "spawn"),
          3,
          [this](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3 || !args[2].isObject()) {
              throw worker_detail::makeWorkerTypeError(
                  r, "Worker spawn requires specifier, name, and instance.");
            }
            std::string spec = args[0].isString() ? args[0].getString(r).utf8(r) : args[0].toString(r).utf8(r);
            std::string name = args[1].isString() ? args[1].getString(r).utf8(r) : "";
            uint32_t id = spawnWorker(r, spec, name, args[2].getObject(r));
            return jsi::Value(static_cast<double>(id));
          }));
  internal.setProperty(
      rt,
      "post",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "post"),
          3,
          [this](jsi::Runtime &r, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[0].isNumber()) return jsi::Value::undefined();
            uint32_t id = static_cast<uint32_t>(args[0].getNumber());
            const jsi::Value *transfer = (count >= 3 && !args[2].isUndefined()) ? &args[2] : nullptr;
            postToWorker(r, id, args[1], transfer);
            return jsi::Value::undefined();
          }));
  internal.setProperty(
      rt,
      "terminate",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "terminate"),
          1,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1 && args[0].isNumber()) {
              terminateWorker(static_cast<uint32_t>(args[0].getNumber()));
            }
            return jsi::Value::undefined();
          }));
  global.setProperty(rt, "__bnWorkerInternal", std::move(internal));

  static constexpr const char *kMainWorkerJs = R"JS(
    (function(g) {
      var api = g.__bnWorkerInternal;
      delete g.__bnWorkerInternal;
      if (!api) return;

      var W = Symbol('bake.worker');
      class Worker {
        constructor(scriptURL, options) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to construct 'Worker': 1 argument required, but only 0 present.");
          }
          var spec;
          if (scriptURL && typeof scriptURL === 'object' && typeof scriptURL.href === 'string') {
            spec = scriptURL.href;
          } else {
            spec = String(scriptURL);
          }
          var name = (options && typeof options === 'object' && options.name != null) ? String(options.name) : '';
          this[W] = {
            id: 0,
            terminated: false,
            listeners: Object.create(null),
            onmessage: null,
            onmessageerror: null,
            onerror: null,
          };
          this[W].id = api.spawn(spec, name, this);
        }
        get onmessage() { return this[W].onmessage; }
        set onmessage(fn) { this[W].onmessage = typeof fn === 'function' ? fn : null; }
        get onmessageerror() { return this[W].onmessageerror; }
        set onmessageerror(fn) { this[W].onmessageerror = typeof fn === 'function' ? fn : null; }
        get onerror() { return this[W].onerror; }
        set onerror(fn) { this[W].onerror = typeof fn === 'function' ? fn : null; }
        postMessage(message, transferOrOptions) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'postMessage' on 'Worker': 1 argument required, but only 0 present.");
          }
          api.post(this[W].id, message, transferOrOptions);
        }
        terminate() {
          if (this[W].terminated) return;
          this[W].terminated = true;
          api.terminate(this[W].id);
        }
        addEventListener(type, listener, options) {
          if (listener == null) return;
          var t = String(type);
          var list = this[W].listeners[t] || (this[W].listeners[t] = []);
          for (var i = 0; i < list.length; i++) if (!list[i].removed && list[i].fn === listener) return;
          var once = typeof options === 'object' && options !== null && !!options.once;
          list.push({ fn: listener, once: once, removed: false });
        }
        removeEventListener(type, listener) {
          var t = String(type);
          var list = this[W].listeners[t];
          if (!list) return;
          for (var i = 0; i < list.length; i++) {
            if (list[i].fn === listener) list[i].removed = true;
          }
          this[W].listeners[t] = list.filter(function(entry) { return !entry.removed; });
        }
        dispatchEvent(event) {
          if (!event || !event.type) return true;
          var t = String(event.type);
          var prop = this[W]['on' + t];
          if (typeof prop === 'function') {
            try { prop.call(this, event); } catch (e) {
              if (g.console) g.console.error(e && e.stack ? e.stack : String(e));
            }
          }
          var list = this[W].listeners[t];
          if (list && list.length > 0) {
            var snap = list.slice();
            for (var i = 0; i < snap.length; i++) {
              var item = snap[i];
              if (item.removed) continue;
              if (item.once) this.removeEventListener(t, item.fn);
              try {
                if (typeof item.fn === 'function') item.fn.call(this, event);
                else if (item.fn && typeof item.fn.handleEvent === 'function') item.fn.handleEvent(event);
              } catch (e) {
                if (g.console) g.console.error(e && e.stack ? e.stack : String(e));
              }
            }
          }
          return !event.defaultPrevented;
        }
      }
      Object.defineProperty(Worker.prototype, Symbol.toStringTag, { value: 'Worker' });
      Object.defineProperty(g, 'Worker', { value: Worker, writable: true, configurable: true, enumerable: false });
    })(globalThis);
  )JS";

  rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(kMainWorkerJs), "bake-main-worker.js");
}

size_t WorkerManager::drainEvents(jsi::Runtime &rt) {
  auto batch = inbox_->takeAll();
  if (batch.empty()) return 0;

  auto dispatchSafe = [&](const std::shared_ptr<jsi::Object> &js_worker, jsi::Object event) {
    jsi::Value fnVal = js_worker->getProperty(rt, "dispatchEvent");
    if (fnVal.isObject() && fnVal.getObject(rt).isFunction(rt)) {
      fnVal.getObject(rt).getFunction(rt).callWithThis(rt, *js_worker, std::move(event));
    }
  };

  auto makePreventDefault = [&]() {
    return jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, "preventDefault"),
        0,
        [](jsi::Runtime &r, const jsi::Value &thisVal, const jsi::Value *, size_t) -> jsi::Value {
          if (thisVal.isObject()) {
            thisVal.getObject(r).setProperty(r, "defaultPrevented", true);
          }
          return jsi::Value::undefined();
        });
  };

  size_t processed = 0;
  for (const auto &ev : batch) {
    // A listener before this one can have closed the page.
    if (cfg_.closed && *cfg_.closed) return processed;
    ++processed;
    try {
      switch (ev.kind) {
        case MainEventKind::Console: {
          if (cfg_.console_log) {
            cfg_.console_log(ev.console_level, ev.message.c_str());
          }
          break;
        }
        case MainEventKind::Message: {
          auto it = workers_.find(ev.worker_id);
          if (it == workers_.end() || !it->second.js_worker) break;
          auto js_worker = it->second.js_worker;
          try {
            jsi::Value data = structuredCloneDeserialize(rt, ev.payload);
            jsi::Object event(rt);
            event.setProperty(rt, "type", jsi::String::createFromAscii(rt, "message"));
            event.setProperty(rt, "data", std::move(data));
            event.setProperty(rt, "origin", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "lastEventId", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "source", jsi::Value::null());
            event.setProperty(rt, "ports", jsi::Array(rt, 0));
            event.setProperty(rt, "target", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "currentTarget", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "isTrusted", true);
            event.setProperty(rt, "defaultPrevented", false);
            event.setProperty(rt, "preventDefault", makePreventDefault());
            dispatchSafe(js_worker, std::move(event));
          } catch (const std::exception &) {
            jsi::Object event(rt);
            event.setProperty(rt, "type", jsi::String::createFromAscii(rt, "messageerror"));
            event.setProperty(rt, "data", jsi::Value::null());
            event.setProperty(rt, "origin", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "lastEventId", jsi::String::createFromAscii(rt, ""));
            event.setProperty(rt, "source", jsi::Value::null());
            event.setProperty(rt, "ports", jsi::Array(rt, 0));
            event.setProperty(rt, "target", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "currentTarget", jsi::Value(rt, *js_worker));
            event.setProperty(rt, "isTrusted", true);
            event.setProperty(rt, "defaultPrevented", false);
            event.setProperty(rt, "preventDefault", makePreventDefault());
            dispatchSafe(js_worker, std::move(event));
          }
          break;
        }
        case MainEventKind::Error: {
          auto it = workers_.find(ev.worker_id);
          if (it == workers_.end() || !it->second.js_worker) break;
          auto js_worker = it->second.js_worker;
          jsi::Object event(rt);
          event.setProperty(rt, "type", jsi::String::createFromAscii(rt, "error"));
          event.setProperty(rt, "message", jsi::String::createFromUtf8(rt, ev.message));
          event.setProperty(rt, "filename", jsi::String::createFromUtf8(rt, ev.filename));
          event.setProperty(rt, "lineno", 0);
          event.setProperty(rt, "colno", 0);
          event.setProperty(rt, "target", jsi::Value(rt, *js_worker));
          event.setProperty(rt, "currentTarget", jsi::Value(rt, *js_worker));
          event.setProperty(rt, "isTrusted", true);
          event.setProperty(rt, "defaultPrevented", false);
          event.setProperty(rt, "preventDefault", makePreventDefault());
          dispatchSafe(js_worker, std::move(event));
          break;
        }
        case MainEventKind::Closed: {
          auto it = workers_.find(ev.worker_id);
          if (it != workers_.end()) {
            auto inst = std::move(it->second.instance);
            workers_.erase(it);
            if (inst) {
              inst->terminateAndJoin();
            }
          }
          break;
        }
      }
    } catch (const std::exception &e) {
      if (cfg_.console_log) {
        std::string msg = "Uncaught Worker event error: ";
        msg += e.what();
        cfg_.console_log(2, msg.c_str());
      }
    } catch (...) {
      if (cfg_.console_log) {
        cfg_.console_log(2, "Uncaught Worker event error");
      }
    }
  }
  rt.drainMicrotasks();
  return processed;
}

} // namespace bake
