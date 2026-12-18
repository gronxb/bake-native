#include "HermesBridge.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstring>
#include <fstream>
#include <stdexcept>
#include <iterator>
#include <optional>
#include <unordered_map>

#if !defined(_WIN32)
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#include <hermes/hermes.h>
#include <jsi/jsi.h>

namespace jsi = facebook::jsi;
using facebook::hermes::HermesRuntime;
using facebook::hermes::IHermesRootAPI;
using Clock = std::chrono::steady_clock;

namespace bake {

namespace {

/// Owning buffer: Hermes keeps a reference to bytecode buffers for the runtime's lifetime.
class VectorBuffer final : public jsi::Buffer {
 public:
  explicit VectorBuffer(std::vector<uint8_t> bytes) : bytes_(std::move(bytes)) {}
  size_t size() const override { return bytes_.size(); }
  const uint8_t *data() const override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

#if !defined(_WIN32)
/// The bytecode file mapped read-only: Hermes runs it in place, pages load on demand,
/// nothing is copied to the heap.
class MappedBuffer final : public jsi::Buffer {
 public:
  static std::shared_ptr<MappedBuffer> open(const std::string &path) {
    int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) return nullptr;
    struct stat st {};
    if (fstat(fd, &st) != 0 || st.st_size <= 0) { ::close(fd); return nullptr; }
    void *p = mmap(nullptr, size_t(st.st_size), PROT_READ, MAP_PRIVATE, fd, 0);
    ::close(fd);
    if (p == MAP_FAILED) return nullptr;
    return std::shared_ptr<MappedBuffer>(new MappedBuffer(static_cast<const uint8_t *>(p), size_t(st.st_size)));
  }
  ~MappedBuffer() override { munmap(const_cast<uint8_t *>(data_), size_); }
  size_t size() const override { return size_; }
  const uint8_t *data() const override { return data_; }

 private:
  MappedBuffer(const uint8_t *data, size_t size) : data_(data), size_(size) {}
  const uint8_t *data_;
  size_t size_;
};
#endif

/// The bytecode at `path`: mapped where the platform can, else read into memory.
std::shared_ptr<const jsi::Buffer> readBytecode(const std::string &path) {
#if !defined(_WIN32)
  if (auto mapped = MappedBuffer::open(path)) return mapped;
#endif
  std::ifstream in(path, std::ios::binary);
  if (!in) return nullptr;
  std::vector<uint8_t> bytes{std::istreambuf_iterator<char>(in), {}};
  return std::make_shared<VectorBuffer>(std::move(bytes));
}

IHermesRootAPI *rootAPI() {
  return jsi::castInterface<IHermesRootAPI>(facebook::hermes::makeHermesRootAPI());
}

double nsSince(Clock::time_point t0) {
  return std::chrono::duration<double, std::nano>(Clock::now() - t0).count();
}

/// Human-readable rendering of a JS value: strings as-is, everything else via
/// JSON.stringify, falling back to String(v) (functions, undefined, cycles...).
std::string describe(jsi::Runtime &rt, const jsi::Value &v) {
  if (v.isString()) return v.getString(rt).utf8(rt);
  if (v.isObject() && !v.getObject(rt).isFunction(rt)) {
    try {
      auto stringify = rt.global().getPropertyAsObject(rt, "JSON").getPropertyAsFunction(rt, "stringify");
      auto json = stringify.call(rt, v);
      if (json.isString()) return json.getString(rt).utf8(rt);
    } catch (const jsi::JSError &) {
      // fall through (e.g. circular structure)
    }
  }
  return v.toString(rt).utf8(rt);
}

JSResult failure(std::string message) {
  JSResult r;
  r.error = std::move(message);
  return r;
}

/// Runs `body` and converts every exception into a JSResult error.
template <typename F>
JSResult guarded(F &&body) {
  try {
    return body();
  } catch (const jsi::JSError &e) {
    return failure(e.getMessage() + (e.getStack().empty() ? "" : "\n" + e.getStack()));
  } catch (const jsi::JSIException &e) {
    return failure(e.what());
  } catch (const std::exception &e) {
    return failure(std::string("C++ exception: ") + e.what());
  } catch (...) {
    return failure("unknown C++ exception");
  }
}

constexpr int kUndefined = 0, kNull = 1, kBool = 2, kNumber = 3, kString = 4, kArray = 5, kObject = 6, kArrayBuffer = 7;

/// jsi -> bake_value (functions / symbols / bigints become undefined).
bake_value fromJSI(jsi::Runtime &rt, const jsi::Value &v, int depth = 0) {
  if (depth > 64) throw jsi::JSError(rt, "native function argument nested too deeply (cycle?)");
  bake_value out;
  if (v.isNull()) out.kind = kNull;
  else if (v.isBool()) { out.kind = kBool; out.boolean = v.getBool(); }
  else if (v.isNumber()) { out.kind = kNumber; out.number = v.getNumber(); }
  else if (v.isString()) { out.kind = kString; out.string = v.getString(rt).utf8(rt); }
  else if (v.isObject()) {
    auto obj = v.getObject(rt);
    if (obj.isArray(rt)) {
      auto arr = obj.getArray(rt);
      out.kind = kArray;
      size_t n = arr.size(rt);
      out.items.reserve(n);
      for (size_t i = 0; i < n; ++i) out.items.push_back(fromJSI(rt, arr.getValueAtIndex(rt, i), depth + 1));
    } else if (obj.isArrayBuffer(rt)) {
      // Borrowed, not copied: `args` keeps the buffer alive for the call, its data block lives
      // outside the moving GC heap, and no JS runs (nothing can detach it) before the native
      // function returns. See `bake_value::bytes`.
      auto buffer = obj.getArrayBuffer(rt);
      out.kind = kArrayBuffer;
      if (auto size = buffer.size(rt)) {
        out.bytes = reinterpret_cast<const char *>(buffer.data(rt));
        out.bytesLength = size;
      }
    } else if (!obj.isFunction(rt)) {
      out.kind = kObject;
      auto names = obj.getPropertyNames(rt);
      size_t n = names.size(rt);
      out.items.reserve(n);
      out.keys.reserve(n);
      for (size_t i = 0; i < n; ++i) {
        auto key = names.getValueAtIndex(rt, i).getString(rt);
        out.keys.push_back(key.utf8(rt));
        out.items.push_back(fromJSI(rt, obj.getProperty(rt, jsi::PropNameID::forString(rt, key)), depth + 1));
      }
    }
  }
  return out;
}

jsi::Value toJSI(jsi::Runtime &rt, const bake_value &v) {
  switch (v.kind) {
    case kNull: return jsi::Value::null();
    case kBool: return jsi::Value(v.boolean);
    case kNumber: return jsi::Value(v.number);
    case kString: return jsi::String::createFromUtf8(rt, v.string);
    case kArray: {
      jsi::Array arr(rt, v.items.size());
      for (size_t i = 0; i < v.items.size(); ++i) arr.setValueAtIndex(rt, i, toJSI(rt, v.items[i]));
      return arr;
    }
    case kObject: {
      jsi::Object obj(rt);
      for (size_t i = 0; i < v.items.size() && i < v.keys.size(); ++i)
        obj.setProperty(rt, jsi::PropNameID::forUtf8(rt, v.keys[i]), toJSI(rt, v.items[i]));
      return obj;
    }
    default: return jsi::Value::undefined();
  }
}

/// `new Error(error.message)` with the other fields of `error` (code, ...) copied onto it.
jsi::Value makeError(jsi::Runtime &rt, const bake_value &error) {
  std::string message = "native function failed";
  if (error.kind == kString) message = error.string;
  for (size_t i = 0; i < error.keys.size(); ++i)
    if (error.keys[i] == "message" && error.items[i].kind == kString) message = error.items[i].string;
  auto err = rt.global().getPropertyAsFunction(rt, "Error").callAsConstructor(rt, jsi::String::createFromUtf8(rt, message)).getObject(rt);
  for (size_t i = 0; i < error.keys.size(); ++i)
    if (error.keys[i] != "message") err.setProperty(rt, jsi::PropNameID::forUtf8(rt, error.keys[i]), toJSI(rt, error.items[i]));
  return err;
}

} // namespace

struct HermesEngine::Impl {
  std::unique_ptr<HermesRuntime> runtime = facebook::hermes::makeHermesRuntime();
  std::vector<std::string> logs;
  std::vector<HostMessage> messages;
  std::vector<std::string> builtinFunctions;  // enumerable globals before any script ran
  uint32_t timeLimitMs = 0;
  // Declared after `runtime`, so destroyed before it.
  struct Pending {
    jsi::Function resolve, reject;
  };
  std::unordered_map<uint64_t, Pending> pending;

  /// Promise ids are process-wide: a settle posted to a root whose runtime was replaced finds no
  /// such id instead of another promise.
  static uint64_t nextPromiseId() {
    static std::atomic<uint64_t> next{0};
    return next.fetch_add(1, std::memory_order_relaxed) + 1;
  }

  /// A pending Promise (JS thread): its resolve / reject go into `pending` under the new id.
  uint64_t makePromise(jsi::Value &out) {
    auto &rt = *runtime;
    uint64_t id = nextPromiseId();
    auto executor = jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forAscii(rt, "executor"), 2,
        [this, id](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *a, size_t) {
          pending.emplace(id, Pending{a[0].getObject(rt).getFunction(rt), a[1].getObject(rt).getFunction(rt)});
          return jsi::Value::undefined();
        });
    out = rt.global().getPropertyAsFunction(rt, "Promise").callAsConstructor(rt, executor);
    return id;
  }
  // Typed entry (`function` / `push*` / `invoke`). Declared after `runtime` (destroyed first).
  std::vector<jsi::Function> functions;  // handle = index + 1
  std::vector<jsi::Value> stack;         // arguments of the next invoke
  std::vector<jsi::Object> open;         // objects being filled (pushObject .. endObject)
  bool stackFailed = false;              // a push failed; the next invoke reports stackError
  std::string stackError;
  // Property names of the payload records (`type`, `target`, `x`, ...) recur on every event:
  // resolved once. Bounded, so keys that come from data cannot grow it without limit.
  std::unordered_map<std::string, jsi::PropNameID> keys;
  static constexpr size_t kMaxKeys = 512, kMaxKeyLength = 32;

  const jsi::PropNameID &key(jsi::Runtime &rt, const char *utf8, size_t length, std::optional<jsi::PropNameID> &scratch) {
    if (length <= kMaxKeyLength) {
      std::string name(utf8, length);
      auto it = keys.find(name);
      if (it != keys.end()) return it->second;
      if (keys.size() < kMaxKeys)
        return keys.emplace(std::move(name), jsi::PropNameID::forUtf8(rt, reinterpret_cast<const uint8_t *>(utf8), length))
            .first->second;
    }
    scratch.emplace(jsi::PropNameID::forUtf8(rt, reinterpret_cast<const uint8_t *>(utf8), length));
    return *scratch;
  }

  /// Runs one stack operation; after a failure the rest are skipped until `invoke` reports it.
  template <typename F>
  void build(F &&op) {
    if (stackFailed) return;
    try {
      op(*runtime);
      return;
    } catch (const jsi::JSError &e) {
      stackError = e.getMessage();
    } catch (const std::exception &e) {
      stackError = e.what();
    } catch (...) {
      stackError = "unknown C++ exception";
    }
    stackFailed = true;
    stack.clear();
    open.clear();
  }

  /// `globalThis.__bnModules.<a>.<b>...` parent object of `path`'s last segment (created as needed).
  bool definePath(const std::string &path, jsi::Value value) {
    auto &rt = *runtime;
    std::vector<std::string> parts;
    size_t start = 0;
    while (true) {
      size_t dot = path.find('.', start);
      parts.push_back(path.substr(start, dot == std::string::npos ? std::string::npos : dot - start));
      if (dot == std::string::npos) break;
      start = dot + 1;
    }
    for (auto &p : parts) if (p.empty()) return false;
    auto object = [&](jsi::Object &parent, const std::string &name) {
      auto v = parent.getProperty(rt, name.c_str());
      if (v.isObject()) return v.getObject(rt);
      jsi::Object fresh(rt);
      parent.setProperty(rt, name.c_str(), fresh);
      return fresh;
    };
    // "a.b" -> globalThis.__bnModules.a.b; "globalThis.x" -> globalThis.x (host plumbing).
    auto global = rt.global();
    bool rooted = parts.size() > 1 && parts[0] == "globalThis";
    auto current = rooted ? std::move(global) : object(global, "__bnModules");
    for (size_t i = rooted ? 1 : 0; i + 1 < parts.size(); ++i) current = object(current, parts[i]);
    current.setProperty(rt, parts.back().c_str(), value);
    return true;
  }

  std::vector<std::string> enumerableGlobalFunctions() {
    auto &rt = *runtime;
    auto global = rt.global();
    auto keys = global.getPropertyNames(rt);
    std::vector<std::string> names;
    for (size_t i = 0, n = keys.size(rt); i < n; ++i) {
      auto name = keys.getValueAtIndex(rt, i).getString(rt).utf8(rt);
      auto v = global.getProperty(rt, name.c_str());
      if (v.isObject() && v.getObject(rt).isFunction(rt)) names.push_back(std::move(name));
    }
    return names;
  }

  /// Time limit for one phase (load, or a batch of calls). The watchdog deadline is
  /// absolute (now + limit), so it must be removed when the phase ends; otherwise it
  /// would fire later and abort an unrelated call on this long-lived runtime.
  class TimeLimitScope {
   public:
    explicit TimeLimitScope(Impl &impl) : impl_(impl) {
      if (impl_.timeLimitMs) impl_.runtime->watchTimeLimit(impl_.timeLimitMs);
    }
    ~TimeLimitScope() {
      if (impl_.timeLimitMs) impl_.runtime->unwatchTimeLimit();
    }

   private:
    Impl &impl_;
  };

  /// globalThis.console.{log,info,warn,error,debug} and globalThis.print -> logs
  void installConsole() {
    auto &rt = *runtime;
    jsi::Object console(rt);
    auto make = [&](const char *name, std::string prefix) {
      return jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, name), 0,
          [this, prefix](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) {
            std::string line = prefix;
            for (size_t i = 0; i < n; ++i) {
              if (i) line += ' ';
              line += describe(rt, args[i]);
            }
            logs.push_back(std::move(line));
            return jsi::Value::undefined();
          });
    };
    console.setProperty(rt, "log", make("log", ""));
    console.setProperty(rt, "debug", make("debug", ""));
    console.setProperty(rt, "info", make("info", "[info] "));
    console.setProperty(rt, "warn", make("warn", "[warn] "));
    console.setProperty(rt, "error", make("error", "[error] "));
    rt.global().setProperty(rt, "console", console);
    rt.global().setProperty(rt, "print", make("print", ""));

    // __host.post(channel, payload): JS -> native outbox, drained by takeMessages().
    jsi::Object host(rt);
    host.setProperty(rt, "post", jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forAscii(rt, "post"), 2,
        [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) {
          HostMessage m;
          if (n > 0) m.channel = describe(rt, args[0]);
          if (n > 1) m.payload = describe(rt, args[1]);
          messages.push_back(std::move(m));
          return jsi::Value::undefined();
        }));
    rt.global().setProperty(rt, "__host", host);
  }

  /// Runs queued promise jobs / queueMicrotask callbacks.
  void drainMicrotasks() {
    while (!runtime->drainMicrotasks()) {
    }
  }
};

HermesEngine HermesEngine::create(uint32_t timeLimitMs) {
  HermesEngine engine;
  engine.impl_ = std::make_shared<Impl>();
  engine.impl_->installConsole();
  engine.impl_->builtinFunctions = engine.impl_->enumerableGlobalFunctions();
  engine.impl_->timeLimitMs = timeLimitMs;
  return engine;
}

unsigned HermesEngine::bytecodeVersion() {
  return rootAPI()->getBytecodeVersion();
}

JSResult HermesEngine::loadBytecode(const std::string &path) const {
  return guarded([&] {
    auto buffer = readBytecode(path);
    if (!buffer) return failure("cannot open " + path);
    if (!rootAPI()->isHermesBytecode(buffer->data(), buffer->size()))
      return failure(path + " is not Hermes bytecode");

    auto &rt = *impl_->runtime;
    Impl::TimeLimitScope limit(*impl_);
    auto t0 = Clock::now();
    auto result = rt.evaluateJavaScript(buffer, "main.js");
    impl_->drainMicrotasks();
    JSResult r;
    r.totalNs = r.firstNs = nsSince(t0);
    r.iterations = 1;
    r.ok = true;
    r.value = describe(rt, result);
    return r;
  });
}

std::vector<std::string> HermesEngine::globalFunctions() const {
  std::vector<std::string> names;
  try {
    auto &builtins = impl_->builtinFunctions;
    for (auto &name : impl_->enumerableGlobalFunctions())
      if (std::find(builtins.begin(), builtins.end(), name) == builtins.end())
        names.push_back(std::move(name));
  } catch (...) {
  }
  return names;
}

JSResult HermesEngine::call(const std::string &name, const std::string &argsJSON, int iterations) const {
  return guarded([&] {
    auto &rt = *impl_->runtime;
    auto global = rt.global();
    auto fnValue = global.getProperty(rt, name.c_str());
    if (!fnValue.isObject() || !fnValue.getObject(rt).isFunction(rt))
      return failure("globalThis." + name + " is not a function");
    auto fn = fnValue.getObject(rt).getFunction(rt);

    // Arguments: JSON array (or a single JSON value) parsed inside the VM.
    auto parse = global.getPropertyAsObject(rt, "JSON").getPropertyAsFunction(rt, "parse");
    auto parsed = parse.call(rt, jsi::String::createFromUtf8(rt, argsJSON.empty() ? "[]" : argsJSON));
    std::vector<jsi::Value> args;
    if (parsed.isObject() && parsed.getObject(rt).isArray(rt)) {
      auto arr = parsed.getObject(rt).getArray(rt);
      for (size_t i = 0, n = arr.size(rt); i < n; ++i) args.push_back(arr.getValueAtIndex(rt, i));
    } else {
      args.push_back(std::move(parsed));
    }
    const jsi::Value *argv = args.empty() ? nullptr : args.data();

    JSResult r;
    r.iterations = std::max(1, iterations);
    Impl::TimeLimitScope limit(*impl_);
    auto t0 = Clock::now();
    jsi::Value last = fn.call(rt, argv, args.size());
    r.firstNs = nsSince(t0);

    auto t1 = Clock::now();
    for (int i = 1; i < r.iterations; ++i) last = fn.call(rt, argv, args.size());
    r.warmNs = r.iterations > 1 ? nsSince(t1) : 0;

    r.totalNs = r.firstNs + r.warmNs;
    impl_->drainMicrotasks();
    r.ok = true;
    r.value = describe(rt, last);
    return r;
  });
}

uint32_t HermesEngine::function(const std::string &name) const {
  try {
    auto &rt = *impl_->runtime;
    auto value = rt.global().getProperty(rt, name.c_str());
    if (!value.isObject()) return 0;
    auto object = value.getObject(rt);
    if (!object.isFunction(rt)) return 0;
    impl_->functions.push_back(object.getFunction(rt));
    return static_cast<uint32_t>(impl_->functions.size());
  } catch (...) {
    return 0;
  }
}

void HermesEngine::pushUndefined() const {
  impl_->build([&](jsi::Runtime &) { impl_->stack.emplace_back(); });
}

void HermesEngine::pushNull() const {
  impl_->build([&](jsi::Runtime &) { impl_->stack.emplace_back(nullptr); });
}

void HermesEngine::pushBool(bool b) const {
  impl_->build([&](jsi::Runtime &) { impl_->stack.emplace_back(b); });
}

void HermesEngine::pushNumber(double n) const {
  impl_->build([&](jsi::Runtime &) { impl_->stack.emplace_back(n); });
}

void HermesEngine::pushString(const char *utf8, size_t length) const {
  impl_->build([&](jsi::Runtime &rt) {
    impl_->stack.emplace_back(jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(utf8), length));
  });
}

void HermesEngine::pushObject() const {
  impl_->build([&](jsi::Runtime &rt) { impl_->open.emplace_back(rt); });
}

void HermesEngine::setKey(const char *utf8, size_t length) const {
  impl_->build([&](jsi::Runtime &rt) {
    auto &stack = impl_->stack;
    if (impl_->open.empty() || stack.empty()) throw std::logic_error("setKey needs an open object and a value");
    jsi::Value value = std::move(stack.back());
    stack.pop_back();
    auto &object = impl_->open.back();
    if (length == 9 && std::memcmp(utf8, "__proto__", 9) == 0) {
      // An own data property, as JSON.parse makes it (a plain set would replace the prototype).
      jsi::Object descriptor(rt);
      descriptor.setProperty(rt, "value", value);
      descriptor.setProperty(rt, "enumerable", true);
      descriptor.setProperty(rt, "writable", true);
      descriptor.setProperty(rt, "configurable", true);
      rt.global().getPropertyAsObject(rt, "Object").getPropertyAsFunction(rt, "defineProperty")
          .call(rt, object, jsi::String::createFromAscii(rt, "__proto__"), descriptor);
      return;
    }
    std::optional<jsi::PropNameID> scratch;
    object.setProperty(rt, impl_->key(rt, utf8, length, scratch), value);
  });
}

void HermesEngine::endObject() const {
  impl_->build([&](jsi::Runtime &) {
    if (impl_->open.empty()) throw std::logic_error("endObject without pushObject");
    impl_->stack.emplace_back(std::move(impl_->open.back()));
    impl_->open.pop_back();
  });
}

void HermesEngine::pushArray(size_t count) const {
  impl_->build([&](jsi::Runtime &rt) {
    auto &stack = impl_->stack;
    if (stack.size() < count) throw std::logic_error("pushArray: fewer values than items");
    jsi::Array array(rt, count);
    size_t base = stack.size() - count;
    for (size_t i = 0; i < count; ++i) array.setValueAtIndex(rt, i, stack[base + i]);
    stack.erase(stack.begin() + static_cast<std::ptrdiff_t>(base), stack.end());
    stack.emplace_back(std::move(array));
  });
}

std::string HermesEngine::invoke(uint32_t fn) const {
  auto &impl = *impl_;
  // The arguments leave the stack before JS runs (a nested entry starts from an empty stack);
  // its storage is handed back afterwards.
  std::vector<jsi::Value> args;
  args.swap(impl.stack);
  auto restore = [&] {
    args.clear();
    if (impl.stack.empty()) impl.stack.swap(args);
  };
  std::string error;
  if (impl.stackFailed) {
    error = "arguments: " + impl.stackError;
  } else if (!impl.open.empty()) {
    error = "arguments: an object was not closed";
  } else if (fn == 0 || fn > impl.functions.size()) {
    error = "unknown function handle";
  }
  impl.stackFailed = false;
  impl.stackError.clear();
  impl.open.clear();
  if (!error.empty()) {
    restore();
    return error;
  }
  JSResult r = guarded([&] {
    auto &rt = *impl.runtime;
    Impl::TimeLimitScope limit(impl);
    impl.functions[fn - 1].call(rt, static_cast<const jsi::Value *>(args.data()), args.size());
    impl.drainMicrotasks();
    JSResult ok;
    ok.ok = true;
    return ok;
  });
  restore();
  if (r.ok) return std::string();
  return r.error.empty() ? std::string("JS call failed") : r.error;
}

bool HermesEngine::defineFunction(const std::string &path, HostFunction fn) const {
  try {
    auto &rt = *impl_->runtime;
    auto name = path.substr(path.rfind('.') == std::string::npos ? 0 : path.rfind('.') + 1);
    auto host = jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forUtf8(rt, name), 0,
        [fn = std::move(fn)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
          bake_value list;
          list.kind = kArray;
          list.items.reserve(n);
          for (size_t i = 0; i < n; ++i) list.items.push_back(fromJSI(rt, args[i]));
          bake_value error;
          bake_value result = fn(list, error);
          if (error.kind != kUndefined) throw jsi::JSError(rt, makeError(rt, error));
          return toJSI(rt, result);
        });
    return impl_->definePath(path, std::move(host));
  } catch (...) {
    return false;
  }
}

bool HermesEngine::defineValue(const std::string &path, const bake_value &value) const {
  try {
    return impl_->definePath(path, toJSI(*impl_->runtime, value));
  } catch (...) {
    return false;
  }
}

bool HermesEngine::defineAsyncFunction(const std::string &path, AsyncHostFunction fn) const {
  try {
    auto &rt = *impl_->runtime;
    auto name = path.substr(path.rfind('.') == std::string::npos ? 0 : path.rfind('.') + 1);
    Impl *impl = impl_.get();
    auto host = jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forUtf8(rt, name), 0,
        [fn = std::move(fn), impl](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
          bake_value list;
          list.kind = kArray;
          for (size_t i = 0; i < n; ++i) list.items.push_back(fromJSI(rt, args[i]));
          jsi::Value promise;
          uint64_t id = impl->makePromise(promise);
          fn(list, id);
          return promise;
        });
    return impl_->definePath(path, std::move(host));
  } catch (...) {
    return false;
  }
}

bool HermesEngine::settle(uint64_t promise, bool ok, const bake_value &value) const {
  auto it = impl_->pending.find(promise);
  if (it == impl_->pending.end()) return false;
  Impl::Pending p = std::move(it->second);
  impl_->pending.erase(it);
  try {
    auto &rt = *impl_->runtime;
    Impl::TimeLimitScope limit(*impl_);
    if (ok) p.resolve.call(rt, toJSI(rt, value));
    else p.reject.call(rt, makeError(rt, value));
    impl_->drainMicrotasks();
  } catch (const std::exception &e) {
    impl_->logs.push_back(std::string("[error] settling native promise: ") + e.what());
  }
  return true;
}

void *HermesEngine::jsiRuntime() const { return static_cast<jsi::Runtime *>(impl_->runtime.get()); }

uint64_t HermesEngine::newPromise(void *outValue) const {
  return impl_->makePromise(*static_cast<jsi::Value *>(outValue));
}

std::vector<HostMessage> HermesEngine::takeMessages() const {
  std::vector<HostMessage> out;
  out.swap(impl_->messages);
  return out;
}

std::vector<std::string> HermesEngine::takeLogs() const {
  std::vector<std::string> out;
  out.swap(impl_->logs);
  return out;
}

bool HermesEngine::hasLogs() const { return !impl_->logs.empty(); }

} // namespace bake
