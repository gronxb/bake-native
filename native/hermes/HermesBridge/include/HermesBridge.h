#pragma once
// Swift-facing C++ API, imported straight into Swift via C++ interop (no ObjC++,
// no C shim). Only std headers here: JSI/Hermes types stay inside HermesBridge.cpp.
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

/// A JS value copied out of / into the runtime for native functions (the C ABI's `bake_value`).
/// `kind` matches `bake_value_kind`: 0 undefined, 1 null, 2 bool, 3 number, 4 string, 5 array,
/// 6 object (`keys[i]` names `items[i]`), 7 ArrayBuffer.
struct bake_value {
  int kind = 0;
  bool boolean = false;
  double number = 0;
  std::string string;
  std::vector<bake_value> items;
  std::vector<std::string> keys;
  /// An ArrayBuffer argument's bytes, borrowed from the JS heap (not copied): valid only while
  /// the native function that received it runs (the JS thread is blocked in it).
  const char *bytes = nullptr;
  size_t bytesLength = 0;
};

namespace bake {

/// Result of loading bytecode or calling a function. Returned by value so C++
/// exceptions never cross into Swift.
struct JSResult {
  bool ok = false;
  std::string value;  // JSON.stringify(result), or String(result) if not JSON-able
  std::string error;  // set when ok == false
  // Timing in nanoseconds (steady_clock, ~42 ns resolution on Apple Silicon).
  // Calls: only jsi::Function::call is timed (not arg parsing / result conversion).
  int iterations = 0;
  double totalNs = 0;  // all calls
  double firstNs = 0;  // first (cold) call, timed alone
  double warmNs = 0;   // calls 2..N timed as one block (avoids per-call clock overhead)
};

/// A message JS posted to the host with `__host.post(channel, payload)`.
struct HostMessage {
  std::string channel;
  std::string payload;
};

/// One Hermes runtime. Copyable (shared_ptr pimpl) so Swift imports it as a value type.
/// Not thread-safe: use it from one thread at a time. It stays loaded between calls, so
/// state a script keeps in globals persists until the next loadBytecode on a new engine.
class HermesEngine {
 public:
  /// `timeLimitMs` (0 = off) aborts runaway JS per phase (a load, or one call() batch); the HBC must be
  /// baked with -emit-async-break-check for the VM to notice.
  static HermesEngine create(uint32_t timeLimitMs);

  /// Bytecode version this VM accepts (must match the hermesc that baked the .hbc).
  static unsigned bytecodeVersion();

  /// Loads a .hbc file and runs its global code. Rejects anything that isn't HBC.
  JSResult loadBytecode(const std::string &path) const;

  /// Enumerable function-valued globals the script defined (runtime built-ins excluded).
  std::vector<std::string> globalFunctions() const;

  /// globalThis[name](...JSON.parse(argsJSON)), called `iterations` times.
  JSResult call(const std::string &name, const std::string &argsJSON, int iterations) const;

  // Typed entry into JS (no JSON): resolve a global function once, push its arguments as JS
  // values built in place, invoke it. The host's per-event path (events, timers, fetch, host
  // events); `call` stays for tools and debug queries that want the result described.

  /// Handle for `globalThis[name]` if it is a function now (0 if not). The handle keeps that
  /// function value for the engine's lifetime: reassigning the global later does not change it.
  uint32_t function(const std::string &name) const;

  /// Argument stack for `invoke`. Scalars push one value; `pushObject` opens an object that
  /// `setKey` fills (each pops the value pushed last) and `endObject` closes onto the stack;
  /// `pushArray(n)` pops the last `n` values into an array. A failure is kept and reported by
  /// the next `invoke`, which also clears the stack.
  void pushUndefined() const;
  void pushNull() const;
  void pushBool(bool b) const;
  void pushNumber(double n) const;
  void pushString(const char *utf8, size_t length) const;
  void pushObject() const;
  void setKey(const char *utf8, size_t length) const;
  void endObject() const;
  void pushArray(size_t count) const;

  /// `fn(...stack)`: the result is discarded (never described), microtasks are drained. Returns
  /// an empty string on success, else the error (message and stack).
  std::string invoke(uint32_t fn) const;

  /// console.log/info/warn/error + print output since the last call; clears the buffer.
  std::vector<std::string> takeLogs() const;
  /// Whether console output is waiting (no allocation).
  bool hasLogs() const;

  /// Native function `globalThis.__bnModules.<path>` (e.g. "Haptics.impact"; intermediate objects are
  /// created; a "globalThis." prefix defines a plain global instead). `fn` gets the arguments as an array and runs synchronously on the calling (JS)
  /// thread. Setting `error` (an object with `message`, optionally `code`, ...) throws a JS Error.
  using HostFunction = std::function<bake_value(const bake_value &args, bake_value &error)>;
  bool defineFunction(const std::string &path, HostFunction fn) const;

  /// Plain value at `globalThis.__bnModules.<path>` (module constants).
  bool defineValue(const std::string &path, const bake_value &value) const;

  /// Like defineFunction, but JS gets a Promise; `fn` receives its id. Settle it later with
  /// `settle` (on the JS thread).
  using AsyncHostFunction = std::function<void(const bake_value &args, uint64_t promise)>;
  bool defineAsyncFunction(const std::string &path, AsyncHostFunction fn) const;

  /// Resolves (`ok`) or rejects (value = {message, code, ...}) a pending promise, then drains
  /// microtasks. False if the id is unknown (already settled / another runtime).
  bool settle(uint64_t promise, bool ok, const bake_value &value) const;

  // Generated C++ glue (native views' and modules' JSI host functions, BakeNativeViews.h) works on
  // the runtime directly. Opaque here so this header stays std-only for Swift.

  /// The `facebook::jsi::Runtime *` of this engine. Use it on the JS thread only.
  void *jsiRuntime() const;

  /// A new pending JS Promise, written into `*outValue` (a `facebook::jsi::Value *`); returns its
  /// id for `settle`. Ids are unique in the process, so a settle that outlives its engine (a
  /// reload) never reaches another runtime's promise. JS thread.
  uint64_t newPromise(void *outValue) const;

  /// Messages posted via `__host.post(channel, payload)` since the last call; clears them.
  /// Every entry into JS (load/call) drains the microtask queue first, so messages from
  /// promise continuations are included.
  std::vector<HostMessage> takeMessages() const;

 private:
  struct Impl;
  std::shared_ptr<Impl> impl_;
};

} // namespace bake
