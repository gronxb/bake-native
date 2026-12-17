#include "bake_jsi.h"
#include "bake_clone.h"
#include "bake_console_format.h"

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <unordered_set>
#include <vector>

#if defined(__ANDROID__) || defined(__APPLE__) || defined(_WIN32) || defined(BAKE_APP_INTL)
#include "bake_intl.h"
#endif

#if defined(__ANDROID__)
#include <dlfcn.h>
#elif defined(BAKE_APP_INTL)
// A GPUI Cargo build archives the generated installer with this bridge. The
// strong reference pulls it in on both MSVC and Apple linkers.
extern "C" void bake_app_install_intl(facebook::jsi::Runtime &, const std::string &,
                                      facebook::jsi::Array &, facebook::jsi::Array &);
#elif defined(__APPLE__)
#include <TargetConditionals.h>
#if TARGET_OS_OSX
#include <dlfcn.h>
#include <mach-o/dyld.h>
#endif
extern "C" void bake_app_install_intl(facebook::jsi::Runtime &, const std::string &,
                                      facebook::jsi::Array &, facebook::jsi::Array &)
    __attribute__((weak_import));
#endif

extern "C" {
struct BakeGpu;
BakeGpu *bake_gpu_new(char *, size_t);
void bake_gpu_free(BakeGpu *);
int bake_gpu_run(BakeGpu *, const uint8_t *, size_t, const uint8_t *, size_t, bake_node *, char *, size_t);
struct BakeUrl;
BakeUrl *bake_url_parse(const uint8_t *input, size_t input_len,
                        const uint8_t *base, size_t base_len, uint8_t has_base);
void bake_url_free(BakeUrl *url);
size_t bake_url_get(const BakeUrl *url, uint32_t part, uint8_t *out_buf, size_t out_cap);
uint8_t bake_url_set(BakeUrl *url, uint32_t part, const uint8_t *val, size_t val_len);
size_t bake_url_form_parse(const uint8_t *input, size_t input_len, uint8_t *out_buf, size_t out_cap);
size_t bake_url_form_encode(const uint8_t *buf, size_t buf_len, uint8_t *out_buf, size_t out_cap);
}

#if defined(__APPLE__)
#include <stdlib.h> // arc4random_buf
#elif defined(_WIN32)
#include <windows.h>
#include <bcrypt.h>
#pragma comment(lib, "bcrypt.lib")
#else
#include <sys/random.h>
#endif

namespace bake {

namespace jsi = facebook::jsi;

namespace {

// A mobile host can outlive its runtime and forward late completions to its replacement.
// Keep module, view and fetch request IDs advancing across runtime reloads.
uint32_t nextRequestId() {
  static std::atomic<uint32_t> next{1};
  return next.fetch_add(1, std::memory_order_relaxed);
}

// The host ABI transports errors as "E_CODE: message". Sync callers also rely on
// the prefix in .message, while promise rejections historically omit it.
enum class ErrorSource { SyncModule, AsyncModule, ViewCommand };

jsi::Value hostError(jsi::Runtime &rt, const std::string &msg, ErrorSource source) {
  const auto sep = msg.find(": ");
  const bool coded = msg.rfind("E_", 0) == 0 && sep != std::string::npos && sep > 2 &&
      msg.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789") == sep;
  auto ctor = rt.global().getPropertyAsFunction(rt, "Error");
  auto error = ctor.callAsConstructor(rt, jsi::String::createFromUtf8(
      rt, coded && source != ErrorSource::SyncModule ? msg.substr(sep + 2) : msg));
  if (coded || source != ErrorSource::ViewCommand) {
    error.asObject(rt).setProperty(rt, "code", jsi::String::createFromUtf8(rt, coded ? msg.substr(0, sep) : "E_NATIVE"));
  }
  return error;
}

uint64_t currentThreadHash() {
  return static_cast<uint64_t>(std::hash<std::thread::id>{}(std::this_thread::get_id()));
}

bool fillRandomBytes(uint8_t *buf, size_t len) {
  if (len == 0) return true;
#if defined(__APPLE__)
  arc4random_buf(buf, len);
  return true;
#elif defined(_WIN32)
  size_t off = 0;
  while (off < len) {
    ULONG chunk = static_cast<ULONG>(std::min<size_t>(len - off, 0x7fffffffUL));
    NTSTATUS status = BCryptGenRandom(nullptr, buf + off, chunk, BCRYPT_USE_SYSTEM_PREFERRED_RNG);
    if (!BCRYPT_SUCCESS(status)) {
      return false;
    }
    off += chunk;
  }
  return true;
#else
  size_t off = 0;
  while (off < len) {
    ssize_t n = getrandom(buf + off, len - off, 0);
    if (n > 0) {
      off += static_cast<size_t>(n);
    } else if (n < 0 && errno == EINTR) {
      continue;
    } else {
      return false;
    }
  }
  return true;
#endif
}

// Unforgeable internal brand attached exclusively to the Crypto instance.
class CryptoBrandState final : public jsi::NativeState {};

// Ensures microtasks still drain when a host-dispatched callback throws, while
// preserving normal exception propagation on the non-throwing path.
struct MicrotaskDrainGuard {
  jsi::Runtime &rt;
  bool drained = false;

  ~MicrotaskDrainGuard() noexcept {
    if (!drained) {
      try {
        rt.drainMicrotasks();
      } catch (...) {
      }
    }
  }

  void drainNow() {
    drained = true;
    rt.drainMicrotasks();
  }
};

class OwnedBuffer final : public jsi::Buffer {
public:
  OwnedBuffer(const uint8_t *bytes, size_t len) : data_(bytes, bytes + len) {}
  size_t size() const override { return data_.size(); }
  const uint8_t *data() const override { return data_.data(); }

private:
  std::vector<uint8_t> data_;
};

bool isValidChunkId(const std::string &id) {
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

class BakeNodeState final : public jsi::NativeState {
public:
  BakeNodeState(bake_node *node, bool is_root, std::shared_ptr<JsiFinalizerStats> stats)
      : node_(node), is_root_(is_root), stats_(std::move(stats)) {}

  ~BakeNodeState() override {
    if (stats_) {
      uint64_t th = currentThreadHash();
      stats_->last_finalizer_thread_hash.store(th, std::memory_order_relaxed);
      stats_->total_finalized.fetch_add(1, std::memory_order_relaxed);
      if (th == stats_->main_thread_hash) {
        stats_->same_thread_finalized.fetch_add(1, std::memory_order_relaxed);
      } else {
        stats_->other_thread_finalized.fetch_add(1, std::memory_order_relaxed);
      }
    }
    if (node_ != nullptr && !is_root_) {
      bake_node_release_async(node_);
      node_ = nullptr;
    }
  }

  bake_node *node() const { return node_; }

private:
  bake_node *node_;
  bool is_root_;
  std::shared_ptr<JsiFinalizerStats> stats_;
};

inline bake_node *unwrapNode(jsi::Runtime &rt, const jsi::Value &val) {
  if (!val.isObject()) return nullptr;
  jsi::Object obj = val.getObject(rt);
  // A typed hasNativeState performs its own getNativeState and dynamic cast.
  if (!obj.hasNativeState(rt)) return nullptr;
  auto state = obj.getNativeState(rt);
  auto *nodeState = dynamic_cast<BakeNodeState *>(state.get());
  return nodeState ? nodeState->node() : nullptr;
}

class BakeUrlState final : public jsi::NativeState {
public:
  explicit BakeUrlState(BakeUrl *url) : url_(url) {}
  ~BakeUrlState() override {
    if (url_ != nullptr) {
      bake_url_free(url_);
      url_ = nullptr;
    }
  }
  BakeUrl *url() const { return url_; }

private:
  BakeUrl *url_;
};

inline BakeUrl *unwrapUrl(jsi::Runtime &rt, const jsi::Value &val) {
  if (!val.isObject()) return nullptr;
  jsi::Object obj = val.getObject(rt);
  if (!obj.hasNativeState<BakeUrlState>(rt)) return nullptr;
  auto state = obj.getNativeState<BakeUrlState>(rt);
  return state ? state->url() : nullptr;
}

jsi::JSError makeTypeError(jsi::Runtime &rt, const std::string &msg) {
  jsi::Function ctor = rt.global().getPropertyAsFunction(rt, "TypeError");
  jsi::Value err = ctor.callAsConstructor(rt, jsi::String::createFromUtf8(rt, msg));
  return jsi::JSError(rt, std::move(err));
}

jsi::JSError makeDOMException(jsi::Runtime &rt, const std::string &msg, const char *name) {
  jsi::Value domExVal = rt.global().getProperty(rt, "DOMException");
  if (domExVal.isObject() && domExVal.getObject(rt).isFunction(rt)) {
    jsi::Value err = domExVal.getObject(rt).getFunction(rt).callAsConstructor(
        rt, jsi::String::createFromUtf8(rt, msg), jsi::String::createFromAscii(rt, name));
    return jsi::JSError(rt, std::move(err));
  }
  return jsi::JSError(rt, msg);
}

double toJsNumber(jsi::Runtime &rt, const jsi::Value &v, jsi::Function *toNumberFn = nullptr) {
  if (v.isNumber()) return v.getNumber();
  if (v.isUndefined()) return std::numeric_limits<double>::quiet_NaN();
  if (v.isNull()) return 0.0;
  if (v.isBool()) return v.getBool() ? 1.0 : 0.0;
  if (v.isBigInt()) {
    throw makeTypeError(rt, "Cannot convert a BigInt value to a number");
  }
  if (v.isSymbol()) {
    throw makeTypeError(rt, "Cannot convert a Symbol value to a number");
  }
  if (toNumberFn) {
    jsi::Value coerced = toNumberFn->call(rt, v);
    return coerced.isNumber() ? coerced.getNumber() : std::numeric_limits<double>::quiet_NaN();
  }
  jsi::Function numFn = rt.global().getPropertyAsFunction(rt, "Number");
  jsi::Value coerced = numFn.call(rt, v);
  return coerced.isNumber() ? coerced.getNumber() : std::numeric_limits<double>::quiet_NaN();
}

bool isIntegerTypedArrayTag(const std::string &tag) {
  static const std::unordered_set<std::string> kIntegerArrays = {
      "Int8Array",    "Uint8Array",   "Uint8ClampedArray",
      "Int16Array",   "Uint16Array",  "Int32Array",
      "Uint32Array",  "BigInt64Array","BigUint64Array",
  };
  return kIntegerArrays.find(tag) != kIntegerArrays.end();
}

void appendU32LE(std::vector<uint8_t> &buf, uint32_t v) {
  buf.push_back(static_cast<uint8_t>(v & 0xff));
  buf.push_back(static_cast<uint8_t>((v >> 8) & 0xff));
  buf.push_back(static_cast<uint8_t>((v >> 16) & 0xff));
  buf.push_back(static_cast<uint8_t>((v >> 24) & 0xff));
}

uint32_t readU32LE(const uint8_t *p) {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) |
         (static_cast<uint32_t>(p[3]) << 24);
}

std::string valueToLogString(jsi::Runtime &rt, const jsi::Value &v) {
  if (v.isUndefined()) return "undefined";
  if (v.isNull()) return "null";
  if (v.isBool()) return v.getBool() ? "true" : "false";
  if (v.isNumber()) {
    std::ostringstream oss;
    oss << v.getNumber();
    return oss.str();
  }
  if (v.isString()) return v.getString(rt).utf8(rt);
  try {
    return v.toString(rt).utf8(rt);
  } catch (...) {
    return "[object]";
  }
}

bake_jsi_value jsiToValue(jsi::Runtime &rt, const jsi::Value &v, int depth = 0) {
  bake_jsi_value out;
  if (depth > 32 || v.isUndefined()) {
    out.kind = BAKE_JSI_UNDEFINED;
    return out;
  }
  if (v.isNull()) {
    out.kind = BAKE_JSI_NULL;
    return out;
  }
  if (v.isBool()) {
    out.kind = BAKE_JSI_BOOL;
    out.boolean = v.getBool() ? 1 : 0;
    return out;
  }
  if (v.isNumber()) {
    out.kind = BAKE_JSI_NUMBER;
    out.number = v.getNumber();
    return out;
  }
  if (v.isString()) {
    out.kind = BAKE_JSI_STRING;
    out.str = v.getString(rt).utf8(rt);
    return out;
  }
  if (v.isObject()) {
    jsi::Object obj = v.getObject(rt);
    if (obj.isFunction(rt)) {
      out.kind = BAKE_JSI_UNDEFINED;
      return out;
    }
    if (obj.isArray(rt)) {
      out.kind = BAKE_JSI_ARRAY;
      jsi::Array arr = obj.getArray(rt);
      size_t n = arr.size(rt);
      out.items.reserve(n);
      for (size_t i = 0; i < n; ++i) {
        out.items.push_back(jsiToValue(rt, arr.getValueAtIndex(rt, i), depth + 1));
      }
      return out;
    }
    if (obj.isArrayBuffer(rt)) {
      out.kind = BAKE_JSI_BYTES;
      jsi::ArrayBuffer ab = obj.getArrayBuffer(rt);
      size_t n = ab.size(rt);
      if (n > 0) {
        const uint8_t *p = ab.data(rt);
        out.bytes.assign(p, p + n);
      }
      return out;
    }
    // Check ArrayBufferView (Uint8Array, DataView, etc.) without overhead for normal objects
    if (obj.hasProperty(rt, "buffer") && obj.hasProperty(rt, "byteLength")) {
      jsi::Value abCtor = rt.global().getProperty(rt, "ArrayBuffer");
      if (abCtor.isObject()) {
        jsi::Value isViewVal = abCtor.getObject(rt).getProperty(rt, "isView");
        if (isViewVal.isObject() && isViewVal.getObject(rt).isFunction(rt)) {
          jsi::Value isViewRes = isViewVal.getObject(rt).getFunction(rt).call(rt, obj);
          if (isViewRes.isBool() && isViewRes.getBool()) {
            jsi::Value bufVal = obj.getProperty(rt, "buffer");
            if (bufVal.isObject() && bufVal.getObject(rt).isArrayBuffer(rt)) {
              jsi::ArrayBuffer ab = bufVal.getObject(rt).getArrayBuffer(rt);
              size_t total = ab.size(rt);
              jsi::Value offVal = obj.getProperty(rt, "byteOffset");
              jsi::Value lenVal = obj.getProperty(rt, "byteLength");
              size_t off = offVal.isNumber() ? static_cast<size_t>(std::max(0.0, offVal.getNumber())) : 0;
              size_t len = lenVal.isNumber() ? static_cast<size_t>(std::max(0.0, lenVal.getNumber())) : 0;
              if (off <= total && len <= total - off) {
                out.kind = BAKE_JSI_BYTES;
                if (len > 0) {
                  const uint8_t *p = ab.data(rt) + off;
                  out.bytes.assign(p, p + len);
                }
                return out;
              }
            }
          }
        }
      }
    }
    out.kind = BAKE_JSI_OBJECT;
    jsi::Array names = obj.getPropertyNames(rt);
    size_t n = names.size(rt);
    out.keys.reserve(n);
    out.items.reserve(n);
    for (size_t i = 0; i < n; ++i) {
      jsi::String key = names.getValueAtIndex(rt, i).getString(rt);
      std::string key_utf8 = key.utf8(rt);
      jsi::Value prop = obj.getProperty(rt, jsi::PropNameID::forString(rt, key));
      out.keys.push_back(std::move(key_utf8));
      out.items.push_back(jsiToValue(rt, prop, depth + 1));
    }
    return out;
  }
  out.kind = BAKE_JSI_UNDEFINED;
  return out;
}

jsi::Value valueToJsi(jsi::Runtime &rt, const bake_jsi_value *v) {
  if (!v) return jsi::Value::undefined();
  switch (v->kind) {
    case BAKE_JSI_UNDEFINED:
      return jsi::Value::undefined();
    case BAKE_JSI_NULL:
      return jsi::Value::null();
    case BAKE_JSI_BOOL:
      return jsi::Value(v->boolean != 0);
    case BAKE_JSI_NUMBER:
      return jsi::Value(v->number);
    case BAKE_JSI_STRING:
      return jsi::String::createFromUtf8(
          rt, reinterpret_cast<const uint8_t *>(v->str.data()), v->str.size());
    case BAKE_JSI_BYTES: {
      size_t len = v->bytes.size();
      jsi::Function u8Ctor = rt.global().getPropertyAsFunction(rt, "Uint8Array");
      jsi::Value u8Val = u8Ctor.callAsConstructor(rt, static_cast<double>(len));
      if (len > 0) {
        jsi::ArrayBuffer ab =
            u8Val.getObject(rt).getProperty(rt, "buffer").getObject(rt).getArrayBuffer(rt);
        if (ab.size(rt) >= len) {
          std::memcpy(ab.data(rt), v->bytes.data(), len);
        }
      }
      return u8Val;
    }
    case BAKE_JSI_ARRAY: {
      jsi::Array arr(rt, v->items.size());
      for (size_t i = 0; i < v->items.size(); ++i) {
        arr.setValueAtIndex(rt, i, valueToJsi(rt, &v->items[i]));
      }
      return arr;
    }
    case BAKE_JSI_OBJECT: {
      jsi::Object obj(rt);
      size_t n = std::min(v->keys.size(), v->items.size());
      for (size_t i = 0; i < n; ++i) {
        obj.setProperty(
            rt,
            jsi::PropNameID::forUtf8(
                rt, reinterpret_cast<const uint8_t *>(v->keys[i].data()), v->keys[i].size()),
            valueToJsi(rt, &v->items[i]));
      }
      return obj;
    }
  }
  return jsi::Value::undefined();
}

// A CSS `font` shorthand: its size, weight, whether it is italic, and its family list (the text
// after the size and an optional line height, as written: the core parses the list).
bool parseCssFontShorthand(const std::string &font, float *out_size, uint16_t *out_weight,
                           bool *out_italic, std::string *out_families) {
  size_t a = 0;
  size_t b = font.size();
  while (a < b && std::isspace(static_cast<unsigned char>(font[a]))) ++a;
  while (b > a && std::isspace(static_cast<unsigned char>(font[b - 1]))) --b;
  if (a >= b) return false;
  std::string t = font.substr(a, b - a);
  if (t.find(';') != std::string::npos || t.find('{') != std::string::npos ||
      t.find('}') != std::string::npos) {
    return false;
  }
  std::string lower = t;
  for (char &ch : lower) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  if (lower.find("var(") != std::string::npos) return false;
  if (lower == "inherit" || lower == "initial" || lower == "unset" || lower == "revert" ||
      lower == "revert-layer") {
    return false;
  }

  size_t i = 0;
  const size_t n = t.size();
  uint16_t weight = 400;
  float size_px = 16.0f;
  bool found_size = false;
  bool italic = false;

  auto nextToken = [&](std::string &tok) -> bool {
    while (i < n && std::isspace(static_cast<unsigned char>(t[i]))) ++i;
    if (i >= n) return false;
    size_t start = i;
    while (i < n && !std::isspace(static_cast<unsigned char>(t[i]))) ++i;
    tok = t.substr(start, i - start);
    return true;
  };

  auto parseLengthPx = [](const std::string &s, float *out) -> bool {
    if (s.empty()) return false;
    char *end = nullptr;
    double val = std::strtod(s.c_str(), &end);
    if (end == s.c_str() || !std::isfinite(val) || val < 0.0) return false;
    std::string unit(end);
    for (char &ch : unit) {
      ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    if (unit == "px") {
      *out = static_cast<float>(val);
      return true;
    }
    if (unit == "pt") {
      *out = static_cast<float>(val * (4.0 / 3.0));
      return true;
    }
    if (unit == "rem" || unit == "em") {
      *out = static_cast<float>(val * 16.0);
      return true;
    }
    if (unit == "%") {
      *out = static_cast<float>(val * 0.16);
      return true;
    }
    return false;
  };

  std::string tok;
  while (nextToken(tok)) {
    std::string ltok = tok;
    for (char &ch : ltok) {
      ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }

    size_t slash = ltok.find('/');
    std::string size_part = (slash == std::string::npos) ? ltok : ltok.substr(0, slash);
    float parsed_px = 0.0f;
    if (parseLengthPx(size_part, &parsed_px)) {
      size_px = parsed_px;
      found_size = true;
      break;
    }
    if (ltok == "italic" || ltok == "oblique") {
      italic = true;
      continue;
    }
    if (ltok == "normal" || ltok == "small-caps") {
      continue;
    }
    if (ltok == "bold" || ltok == "bolder") {
      weight = 700;
      continue;
    }
    if (ltok == "lighter") {
      weight = 300;
      continue;
    }
    char *end = nullptr;
    long w = std::strtol(ltok.c_str(), &end, 10);
    if (end != ltok.c_str() && *end == '\0' && w >= 1 && w <= 1000) {
      weight = static_cast<uint16_t>(w);
      continue;
    }
    return false;
  }

  if (!found_size) return false;
  while (i < n && std::isspace(static_cast<unsigned char>(t[i]))) ++i;
  // `15px / 20px Inter`: the line height written apart from the size.
  if (i < n && t[i] == '/') {
    ++i;
    std::string line_height;
    if (!nextToken(line_height)) return false;
    while (i < n && std::isspace(static_cast<unsigned char>(t[i]))) ++i;
  }
  if (i >= n) return false;

  *out_size = size_px > 0.0f ? size_px : 16.0f;
  *out_weight = weight;
  *out_italic = italic;
  *out_families = t.substr(i);
  return true;
}

} // namespace

JsiBridge::JsiBridge(jsi::Runtime &rt, bake_doc *doc, JsiEnv env)
    : rt_(rt), doc_(doc), env_(env), finalizer_stats_(std::make_shared<JsiFinalizerStats>()) {
  finalizer_stats_->main_thread_hash = currentThreadHash();
}

JsiBridge::~JsiBridge() {
  worker_manager_.reset();
  timers_.clear();
  rafs_.clear();
  pending_fetches_.clear();
  pending_promises_.clear();
  baked_nodes_.clear();
  baked_key_to_idx_.clear();
  root_handle_.reset();
}

void JsiBridge::ensureBakedIndex() {
  if (baked_index_built_ || hydration_taken_) return;
  baked_index_built_ = true;
  baked_nodes_.clear();
  baked_key_to_idx_.clear();
  bake_node *root = bake_doc_root(doc_);
  if (!root) return;
  // Walk baked tree in exact `.baked` row (DFS pre-order) order so indices match baked row indices 1:1.
  std::vector<bake_node *> stack;
  auto pushChildren = [&stack](bake_node *parent) {
    const size_t start = stack.size();
    for (auto *c = bake_node_first_child(parent); c; c = bake_node_next_sibling(c)) {
      stack.push_back(c);
    }
    std::reverse(stack.begin() + start, stack.end());
  };
  pushChildren(root);
  while (!stack.empty()) {
    bake_node *cur = stack.back();
    stack.pop_back();
    uint32_t idx = static_cast<uint32_t>(baked_nodes_.size());
    baked_nodes_.push_back(cur);
    baked_key_to_idx_[node_event_key(cur)] = idx;
    pushChildren(cur);
  }
}

jsi::Object JsiBridge::makeNodeHandle(bake_node *node, bool is_root) {
  jsi::Object handle(rt_);
  handle.setNativeState(rt_, std::make_shared<BakeNodeState>(node, is_root, finalizer_stats_));
  return handle;
}

jsi::Object JsiBridge::getOrCreateRootHandle() {
  if (!root_handle_) {
    bake_node *root = bake_doc_root(doc_);
    root_handle_ = std::make_unique<jsi::Object>(makeNodeHandle(root, true));
  }
  return jsi::Value(rt_, *root_handle_).getObject(rt_);
}

jsi::Object JsiBridge::buildHydrationSubtree(bake_node *node) {
  // Retain node for its single JS handle (tree ref + JS handle ref = 2).
  bake_node_retain(node);

  jsi::Object entry(rt_);
  entry.setProperty(rt_, "h", makeNodeHandle(node, false));
  entry.setProperty(rt_, "kind", static_cast<double>(bake_node_kind(node)));
  entry.setProperty(rt_, "customType", static_cast<double>(bake_node_custom_type(node)));

  std::vector<bake_node *> kids;
  for (bake_node *c = bake_node_first_child(node); c != nullptr; c = bake_node_next_sibling(c)) {
    kids.push_back(c);
  }
  jsi::Array arr(rt_, kids.size());
  for (size_t i = 0; i < kids.size(); ++i) {
    arr.setValueAtIndex(rt_, i, buildHydrationSubtree(kids[i]));
  }
  entry.setProperty(rt_, "children", std::move(arr));
  return entry;
}

void JsiBridge::updateViewport(float viewport_w, float viewport_h, float dpr) {
  jsi::Object vp(rt_);
  vp.setProperty(rt_, "width", static_cast<double>(viewport_w));
  vp.setProperty(rt_, "height", static_cast<double>(viewport_h));
  vp.setProperty(rt_, "scale", static_cast<double>(dpr));
  float font_scale = doc_ ? bake_doc_font_scale(doc_) : 1.0f;
  vp.setProperty(rt_, "fontScale", static_cast<double>(font_scale));
  rt_.global().setProperty(rt_, "__bnViewport", std::move(vp));
}

void JsiBridge::setFontScale(float font_scale) {
  jsi::Value existing = rt_.global().getProperty(rt_, "__bnViewport");
  if (existing.isObject()) {
    jsi::Object vp = existing.asObject(rt_);
    vp.setProperty(rt_, "fontScale", static_cast<double>(font_scale));
  }
}

void JsiBridge::setLocale(const char *locale, const char *dir) {
  rt_.global().setProperty(rt_, "__bnLocale", jsi::String::createFromUtf8(rt_, locale ? locale : "en"));
  rt_.global().setProperty(rt_, "__bnDir", jsi::String::createFromUtf8(rt_, dir ? dir : "ltr"));
}

void JsiBridge::setScreen(const char *screen) {
  if (screen && screen[0] != '\0') {
    rt_.global().setProperty(rt_, "__bnScreen", jsi::String::createFromUtf8(rt_, screen));
  } else {
    rt_.global().setProperty(rt_, "__bnScreen", jsi::Value::undefined());
  }
}

void JsiBridge::setScreenGroup(const char *group) {
  if (group && group[0] != '\0') {
    rt_.global().setProperty(rt_, "__bnScreenGroup", jsi::String::createFromUtf8(rt_, group));
  } else {
    rt_.global().setProperty(rt_, "__bnScreenGroup", jsi::Value::undefined());
  }
}

void JsiBridge::setScreenParams(const bake_jsi_value *params) {
  if (!params || params->kind != BAKE_JSI_OBJECT) {
    rt_.global().setProperty(rt_, "__bnScreenParams", jsi::Value::undefined());
    return;
  }
  rt_.global().setProperty(rt_, "__bnScreenParams", valueToJsi(rt_, params));
}

void JsiBridge::setGlobal(const char *name, const bake_jsi_value *value) {
  if (!name || name[0] == '\0') return;
  rt_.global().setProperty(rt_, name, valueToJsi(rt_, value));
}

void JsiBridge::install(float viewport_w, float viewport_h, float dpr) {
  jsi::Object global = rt_.global();

#if defined(BAKE_APP_INTL)
  intl::bind(rt_, bake_app_install_intl);
#elif defined(__ANDROID__) || defined(__APPLE__) || defined(_WIN32)
  // Only bundles with extensions call this. Keep any dynamically loaded Intl library
  // resident while a runtime may still own its host functions and finalizers.
  intl::bind(rt_, [](jsi::Runtime &rt, const std::string &version, jsi::Array &locales, jsi::Array &apis) {
#if defined(__ANDROID__)
    static void *library = dlopen("libbakeapp-intl.so", RTLD_NOW | RTLD_LOCAL);
    static auto install = library ? reinterpret_cast<intl::Install>(dlsym(library, "bake_app_install_intl")) : nullptr;
#elif defined(__APPLE__)
    intl::Install install = bake_app_install_intl;
#if TARGET_OS_OSX
    std::string load_error;
    if (!install) {
      static intl::Install cached_install = nullptr;
      if (!cached_install) {
        auto try_load = [&](const char *path, bool record_error) -> intl::Install {
          if (!path || !path[0]) return nullptr;
          void *lib = dlopen(path, RTLD_NOW | RTLD_LOCAL);
          if (!lib) {
            if (record_error) {
              const char *err = dlerror();
              load_error = std::string("failed to load ") + path + ": " + (err ? err : "unknown dlopen error");
            }
            return nullptr;
          }
          auto fn = reinterpret_cast<intl::Install>(dlsym(lib, "bake_app_install_intl"));
          if (!fn && record_error) {
            load_error = std::string(path) + " is missing symbol bake_app_install_intl";
          }
          return fn;
        };
        if (const char *env_path = std::getenv("BAKE_APP_INTL_LIB"); env_path && env_path[0]) {
          cached_install = try_load(env_path, true);
          // Explicit BAKE_APP_INTL_LIB fails closed rather than silently loading a packaged dylib.
        } else {
          uint32_t size = 0;
          _NSGetExecutablePath(nullptr, &size);
          if (size > 0) {
            std::string exe(size, '\0');
            if (_NSGetExecutablePath(exe.data(), &size) == 0) {
              exe.resize(std::strlen(exe.c_str()));
              auto slash = exe.rfind('/');
              if (slash != std::string::npos) {
                auto macos_dir = exe.substr(0, slash);
                auto contents_slash = macos_dir.rfind('/');
                if (contents_slash != std::string::npos) {
                  auto fw = macos_dir.substr(0, contents_slash) + "/Frameworks/libbakeapp-intl.dylib";
                  cached_install = try_load(fw.c_str(), false);
                }
              }
            }
          }
          if (!cached_install) {
            cached_install = try_load("libbakeapp-intl.dylib", false);
          }
        }
      }
      install = cached_install;
    }
    if (!install && !load_error.empty()) {
      throw jsi::JSError(rt, "Rebuild the native host with the bundle's Intl extensions (" + load_error + ")");
    }
#endif
#elif defined(_WIN32)
    static intl::Install cached_install = nullptr;
    if (!cached_install) {
      auto try_load = [](const std::wstring &path) -> intl::Install {
        if (path.empty()) return nullptr;
        HMODULE lib = LoadLibraryW(path.c_str());
        if (!lib) return nullptr;
        return reinterpret_cast<intl::Install>(GetProcAddress(lib, "bake_app_install_intl"));
      };
      wchar_t env_buf[32768];
      DWORD env_len = GetEnvironmentVariableW(L"BAKE_APP_INTL_LIB", env_buf, 32768);
      if (env_len > 0 && env_len < 32768) {
        cached_install = try_load(std::wstring(env_buf, env_len));
      } else {
        wchar_t exe_buf[32768];
        DWORD exe_len = GetModuleFileNameW(nullptr, exe_buf, 32768);
        if (exe_len > 0 && exe_len < 32768) {
          std::wstring exe(exe_buf, exe_len);
          auto slash = exe.find_last_of(L"\\/");
          if (slash != std::wstring::npos) {
            cached_install = try_load(exe.substr(0, slash + 1) + L"bakeapp-intl.dll");
          }
        }
        if (!cached_install) {
          cached_install = try_load(L"bakeapp-intl.dll");
        }
      }
    }
    intl::Install install = cached_install;
#endif
    if (!install) throw jsi::JSError(rt, "Rebuild the native host with the bundle's Intl extensions");
    install(rt, version, locales, apis);
  });
#endif

  updateViewport(viewport_w, viewport_h, dpr);
  setLocale("en", "ltr");
  global.setProperty(
      rt_,
      "__bnPlatform",
      jsi::String::createFromUtf8(rt_, env_.platform_os ? env_.platform_os : "macos"));

  if (env_.set_screen_group) {
    global.setProperty(
        rt_,
        "__bnSetScreenGroup",
        jsi::Function::createFromHostFunction(
            rt_,
            jsi::PropNameID::forAscii(rt_, "__bnSetScreenGroup"),
            1,
            [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
              std::string grp;
              if (count >= 1 && args[0].isString()) {
                grp = args[0].getString(rt).utf8(rt);
              }
              env_.set_screen_group(env_.ctx, grp.c_str());
              return jsi::Value::undefined();
            }));
  }

  // Install global __bn primitive layer
  jsi::Object bnObj(rt_);

  bnObj.setProperty(
      rt_,
      "root",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "root"),
          0,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            return getOrCreateRootHandle();
          }));

  bnObj.setProperty(
      rt_,
      "create",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "create"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) {
              throw jsi::JSError(rt, "__bn.create(kind): expected numeric kind");
            }
            uint32_t kind = static_cast<uint32_t>(args[0].getNumber());
            bake_node *node = bake_node_create(doc_, kind);
            if (!node) {
              throw jsi::JSError(rt, "__bn.create: invalid kind");
            }
            return makeNodeHandle(node, false);
          }));

  bnObj.setProperty(
      rt_,
      "createCustom",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "createCustom"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) {
              throw jsi::JSError(rt, "__bn.createCustom(typeId): expected numeric typeId");
            }
            uint32_t tid = static_cast<uint32_t>(args[0].getNumber());
            bake_node *node = bake_node_create_custom(doc_, tid);
            if (!node) {
              throw jsi::JSError(rt, "__bn.createCustom: failed");
            }
            return makeNodeHandle(node, false);
          }));

  bnObj.setProperty(
      rt_,
      "registerCustomView",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "registerCustomView"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) return jsi::Value(0);
            std::string name = args[0].getString(rt).utf8(rt);
            uint32_t id = bake_doc_register_custom_view(doc_, name.data(), name.size());
            return jsi::Value(static_cast<double>(id));
          }));

  bnObj.setProperty(
      rt_,
      "hasBakedTree",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "hasBakedTree"),
          0,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            if (hydration_taken_) return jsi::Value(false);
            bake_node *root = bake_doc_root(doc_);
            return jsi::Value(root != nullptr && bake_node_first_child(root) != nullptr);
          }));

  bnObj.setProperty(
      rt_,
      "bakedNodeIndex",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "bakedNodeIndex"),
          1,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (hydration_taken_ || count < 1 || !args[0].isNumber()) return jsi::Value(-1);
            ensureBakedIndex();
            auto it = baked_key_to_idx_.find(args[0].getNumber());
            if (it == baked_key_to_idx_.end()) return jsi::Value(-1);
            return jsi::Value(static_cast<double>(it->second));
          }));

  bnObj.setProperty(
      rt_,
      "bakedNode",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "bakedNode"),
          1,
          [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (hydration_taken_ || count < 1 || !args[0].isNumber()) return jsi::Value::null();
            ensureBakedIndex();
            double raw = args[0].getNumber();
            if (raw < 0) return jsi::Value::null();
            size_t idx = static_cast<size_t>(raw);
            if (idx >= baked_nodes_.size()) return jsi::Value::null();
            // Borrowed (non-owning) handle: Doc keeps ownership until takeHydrationTree() or teardown.
            return makeNodeHandle(baked_nodes_[idx], true);
          }));

  bnObj.setProperty(
      rt_,
      "takeHydrationTree",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "takeHydrationTree"),
          0,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            if (hydration_taken_) return jsi::Value::null();
            hydration_taken_ = true;
            baked_nodes_.clear();
            baked_key_to_idx_.clear();
            bake_node *root = bake_doc_root(doc_);
            bake_node *first = bake_node_first_child(root);
            if (first == nullptr) return jsi::Value::null();

            std::vector<bake_node *> top_kids;
            for (bake_node *c = first; c != nullptr; c = bake_node_next_sibling(c)) {
              top_kids.push_back(c);
            }
            jsi::Array arr(rt, top_kids.size());
            for (size_t i = 0; i < top_kids.size(); ++i) {
              arr.setValueAtIndex(rt, i, buildHydrationSubtree(top_kids[i]));
            }
            jsi::Object out(rt);
            out.setProperty(rt, "root", getOrCreateRootHandle());
            out.setProperty(rt, "children", std::move(arr));
            return out;
          }));

  bnObj.setProperty(
      rt_,
      "evalChunk",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "evalChunk"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) {
              throw jsi::JSError(rt, "__bn.evalChunk(chunkId): expected string chunkId");
            }
            std::string chunk_id = args[0].getString(rt).utf8(rt);
            if (!isValidChunkId(chunk_id)) {
              throw jsi::JSError(rt, "__bn.evalChunk: invalid chunkId '" + chunk_id + "'");
            }
            if (evaluated_chunks_.count(chunk_id) > 0) {
              return jsi::Value(true);
            }
            if (!env_.load_chunk) {
              throw jsi::JSError(rt, "__bn.evalChunk: host does not support lazy chunk loading");
            }
            std::shared_ptr<const jsi::Buffer> buf;
            std::string err;
            int rc = env_.load_chunk(env_.ctx, chunk_id.c_str(), &buf, &err);
            if (rc <= 0 || !buf) {
              throw jsi::JSError(rt, "__bn.evalChunk('" + chunk_id + "'): " +
                                         (err.empty() ? "chunk not found" : err));
            }
            evaluated_chunks_.insert(chunk_id);
            try {
              rt.evaluateJavaScript(buf, chunk_id);
            } catch (...) {
              evaluated_chunks_.erase(chunk_id);
              throw;
            }
            return jsi::Value(true);
          }));

  bnObj.setProperty(
      rt_,
      "style",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "style"),
          4,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 4) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            uint16_t key = static_cast<uint16_t>(args[1].getNumber());
            double value = args[2].getNumber();
            uint8_t unit = static_cast<uint8_t>(args[3].getNumber());
            bake_node_set_style(node, key, value, unit);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_, "tryStyleTranslate",
      jsi::Function::createFromHostFunction(
          rt_, jsi::PropNameID::forAscii(rt_, "tryStyleTranslate"), 3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3) return jsi::Value(false);
            return jsi::Value(bake_node_try_style_translate(
                unwrapNode(rt, args[0]), args[1].getNumber(), args[2].getNumber()) != 0);
          }));

  // Direct zero-layout compositor bypasses (for 60/120fps animations & Octane signals)
  bnObj.setProperty(
      rt_,
      "transform",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "transform"),
          7,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 7) return jsi::Value(false);
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value(false);
            uint8_t applied = bake_node_set_transform_direct_fast(
                node,
                static_cast<float>(args[1].getNumber()),
                static_cast<float>(args[2].getNumber()),
                static_cast<float>(args[3].getNumber()),
                static_cast<float>(args[4].getNumber()),
                static_cast<float>(args[5].getNumber()),
                static_cast<float>(args[6].getNumber()));
            return jsi::Value(applied != 0);
          }));

  // Keep the checked NativeState alive with the ref's setter. Repeated writes need
  // neither a JS handle clone nor another NativeState lookup or cast.
  bnObj.setProperty(
      rt_, "bindTranslation",
      jsi::Function::createFromHostFunction(
          rt_, jsi::PropNameID::forAscii(rt_, "bindTranslation"), 1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (!count || !args[0].isObject()) return jsi::Value::undefined();
            auto handle = args[0].getObject(rt);
            if (!handle.hasNativeState<BakeNodeState>(rt)) return jsi::Value::undefined();
            auto state = handle.getNativeState<BakeNodeState>(rt);
            return jsi::Function::createFromHostFunction(
                rt, jsi::PropNameID::forAscii(rt, "translate"), 2,
                [state = std::move(state)](jsi::Runtime &, const jsi::Value &,
                                           const jsi::Value *xy, size_t n) -> jsi::Value {
                  if (n < 2 || !xy[0].isNumber() || !xy[1].isNumber()) return jsi::Value(false);
                  return jsi::Value(bake_node_set_transform_direct_fast(
                      state->node(), 1, 0, 0, 1,
                      static_cast<float>(xy[0].getNumber()), static_cast<float>(xy[1].getNumber())) != 0);
                });
          }));

  bnObj.setProperty(
      rt_,
      "translate",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "translate"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3) return jsi::Value(false);
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value(false);
            uint8_t applied = bake_node_set_transform_direct_fast(
                node,
                1.0f,
                0.0f,
                0.0f,
                1.0f,
                static_cast<float>(args[1].getNumber()),
                static_cast<float>(args[2].getNumber()));
            return jsi::Value(applied != 0);
          }));

  bnObj.setProperty(
      rt_,
      "opacity",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "opacity"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            bake_node_set_opacity_direct(node, static_cast<float>(args[1].getNumber()));
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "text",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "text"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_text(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "image",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "image"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_image(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(rt_, "gpu", jsi::Function::createFromHostFunction(
      rt_, jsi::PropNameID::forAscii(rt_, "gpu"), 0,
      [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
        char message[1024] = {};
        auto gpu = std::shared_ptr<BakeGpu>(bake_gpu_new(message, sizeof(message)), bake_gpu_free);
        if (!gpu) throw jsi::JSError(rt, message);
        return jsi::Function::createFromHostFunction(
            rt, jsi::PropNameID::forAscii(rt, "gpuCommands"), 5,
            [gpu](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) -> jsi::Value {
              if (!n || !args[0].isString()) throw makeTypeError(rt, "Missing GPU commands");
              std::string json = args[0].getString(rt).utf8(rt);
              const uint8_t *data = nullptr;
              size_t length = 0;
              if (n >= 4 && args[1].isObject()) {
                auto ab = args[1].getObject(rt).getArrayBuffer(rt);
                double start = args[2].asNumber(), len = args[3].asNumber();
                if (!(start >= 0 && len >= 0 && start + len <= ab.size(rt)))
                  throw makeTypeError(rt, "Invalid GPU upload range");
                length = static_cast<size_t>(len);
                if (length) data = ab.data(rt) + static_cast<size_t>(start);
              }
              char error[2048] = {};
              int result = bake_gpu_run(gpu.get(), reinterpret_cast<const uint8_t *>(json.data()), json.size(),
                  data, length, n > 4 ? unwrapNode(rt, args[4]) : nullptr, error, sizeof(error));
              if (result < 0) throw jsi::JSError(rt, error);
              return jsi::Value(result == 1);
            });
      }));

  auto customFloatsFn = [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
    if (count < 2 || !args[1].isObject()) return jsi::Value(false);
    bake_node *node = unwrapNode(rt, args[0]);
    if (!node) return jsi::Value(false);
    jsi::Object typed = args[1].getObject(rt);
    if (typed.hasProperty(rt, "buffer")) {
      jsi::Value bufVal = typed.getProperty(rt, "buffer");
      if (bufVal.isObject()) {
        jsi::ArrayBuffer ab = bufVal.getObject(rt).getArrayBuffer(rt);
        size_t byte_off = static_cast<size_t>(typed.getProperty(rt, "byteOffset").getNumber());
        size_t elem_len = static_cast<size_t>(typed.getProperty(rt, "length").getNumber());
        if (byte_off + elem_len * sizeof(float) <= ab.size(rt)) {
          const float *ptr = reinterpret_cast<const float *>(ab.data(rt) + byte_off);
          uint8_t applied = bake_node_set_custom_floats_fast(node, ptr, elem_len);
          return jsi::Value(applied != 0);
        }
      }
    }
    if (typed.isArray(rt)) {
      jsi::Array arr = typed.asArray(rt);
      size_t n = arr.size(rt);
      std::vector<float> tmp(n);
      for (size_t i = 0; i < n; ++i) {
        tmp[i] = static_cast<float>(arr.getValueAtIndex(rt, i).getNumber());
      }
      uint8_t applied = bake_node_set_custom_floats_fast(node, tmp.data(), tmp.size());
      return jsi::Value(applied != 0);
    }
    return jsi::Value(false);
  };
  bnObj.setProperty(rt_, "chart", jsi::Function::createFromHostFunction(rt_, jsi::PropNameID::forAscii(rt_, "chart"), 2, customFloatsFn));
  bnObj.setProperty(rt_, "customFloats", jsi::Function::createFromHostFunction(rt_, jsi::PropNameID::forAscii(rt_, "customFloats"), 2, customFloatsFn));

  bnObj.setProperty(
      rt_,
      "customPayload",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "customPayload"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_custom_payload(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "className",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "className"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string utf8 = args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            bake_node_set_class(node, utf8.data(), utf8.size());
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "attr",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "attr"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[1].isString()) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            std::string name = args[1].getString(rt).utf8(rt);
            if (count < 3 || args[2].isNull() || args[2].isUndefined()) {
              bake_node_set_attr(node, name.data(), name.size(), nullptr, 0);
            } else {
              std::string val = args[2].isString() ? args[2].getString(rt).utf8(rt) : valueToLogString(rt, args[2]);
              bake_node_set_attr(node, name.data(), name.size(), val.data(), val.size());
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "stylesheet",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "stylesheet"),
          2,
          // stylesheet(css): add css unless it is loaded. stylesheet(css, key): the stylesheet
          // named key is css, replaced where it stands in the cascade (empty css removes it).
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) return jsi::Value(false);
            std::string css = args[0].getString(rt).utf8(rt);
            std::string key = count > 1 && args[1].isString() ? args[1].getString(rt).utf8(rt) : std::string();
            int rc = key.empty() ? bake_doc_load_stylesheet(doc_, css.data(), css.size())
                                 : bake_doc_set_stylesheet(doc_, key.data(), key.size(), css.data(), css.size());
            return jsi::Value(rc == 0);
          }));

  bnObj.setProperty(
      rt_,
      "handlers",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "handlers"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) return jsi::Value::undefined();
            uint32_t mask = static_cast<uint32_t>(args[1].getNumber());
            bake_node_set_handlers(node, mask);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "insert",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "insert"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *parent = unwrapNode(rt, args[0]);
            bake_node *child = unwrapNode(rt, args[1]);
            bake_node *before = (count >= 3 && !args[2].isNull() && !args[2].isUndefined())
                                  ? unwrapNode(rt, args[2])
                                  : nullptr;
            if (parent && child) bake_node_insert(parent, child, before);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "remove",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "remove"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::Value::undefined();
            bake_node *parent = unwrapNode(rt, args[0]);
            bake_node *child = unwrapNode(rt, args[1]);
            if (parent && child) bake_node_remove(parent, child);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "clear",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "clear"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value::undefined();
            bake_node *parent = unwrapNode(rt, args[0]);
            if (parent) bake_node_clear_children(parent);
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "commit",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "commit"),
          0,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            bake_commit_stats stats{};
            bake_doc_commit_current(doc_, &stats);
            if (env_.on_commit && (stats.host_calls > 0 || stats.layout_ms > 0.0)) {
              env_.on_commit(env_.ctx, stats);
            }
            jsi::Object out(rt);
            out.setProperty(rt, "nodesVisited", static_cast<double>(stats.nodes_visited));
            out.setProperty(rt, "hostCalls", static_cast<double>(stats.host_calls));
            out.setProperty(rt, "layoutMs", stats.layout_ms);
            return out;
          }));

  bnObj.setProperty(
      rt_,
      "key",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "key"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value(0.0);
            bake_node *node = unwrapNode(rt, args[0]);
            return jsi::Value(node_event_key(node));
          }));

  bnObj.setProperty(
      rt_,
      "rect",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "rect"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            bake_frame f{0, 0, 0, 0};
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                bake_node_get_rect(node, &f);
              }
            }
            jsi::Object o(rt);
            o.setProperty(rt, "x", static_cast<double>(f.x));
            o.setProperty(rt, "y", static_cast<double>(f.y));
            o.setProperty(rt, "width", static_cast<double>(f.w));
            o.setProperty(rt, "height", static_cast<double>(f.h));
            return o;
          }));

  bnObj.setProperty(
      rt_,
      "scrollSize",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "scrollSize"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            bake_frame f{0, 0, 0, 0};
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                bake_node_get_scroll_size(node, &f);
              }
            }
            jsi::Object o(rt);
            o.setProperty(rt, "width", static_cast<double>(f.w));
            o.setProperty(rt, "height", static_cast<double>(f.h));
            return o;
          }));

  bnObj.setProperty(
      rt_,
      "computedStyle",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "computedStyle"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[1].isString()) {
              return jsi::String::createFromUtf8(rt, "");
            }
            bake_node *node = unwrapNode(rt, args[0]);
            if (!node) {
              return jsi::String::createFromUtf8(rt, "");
            }
            std::string prop = args[1].getString(rt).utf8(rt);
            char stack_buf[512];
            size_t need = bake_node_computed_style(node, prop.data(), prop.size(), stack_buf, sizeof(stack_buf));
            if (need == 0) {
              return jsi::String::createFromUtf8(rt, "");
            }
            if (need < sizeof(stack_buf)) {
              return jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(stack_buf), need);
            }
            std::string big(need + 1, '\0');
            bake_node_computed_style(node, prop.data(), prop.size(), big.data(), big.size());
            return jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(big.data()), need);
          }));

  bnObj.setProperty(
      rt_,
      "focus",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "focus"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                uint8_t vis = (count >= 2 && args[1].isBool() && args[1].getBool()) ? 1 : 0;
                bake_node_focus(node, vis);
              }
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "blur",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "blur"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) bake_node_blur(node);
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "scrollTo",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "scrollTo"),
          4,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 3) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                float x = static_cast<float>(args[1].getNumber());
                float y = static_cast<float>(args[2].getNumber());
                uint8_t anim = (count >= 4 && args[3].isBool() && args[3].getBool()) ? 1 : 0;
                bake_node_scroll_to(node, x, y, anim);
              }
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "showPopover",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "showPopover"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) {
                uint8_t ld = (count >= 2 && args[1].isBool() && !args[1].getBool()) ? 0 : 1;
                // The third argument, the node that showed the popover (`{ source }`), if any.
                bake_node *source = count >= 3 ? unwrapNode(rt, args[2]) : nullptr;
                bake_node_show_popover_from(node, ld, source);
              }
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "showModal",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "showModal"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) bake_node_show_modal(node);
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "hideOverlay",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "hideOverlay"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1) {
              if (bake_node *node = unwrapNode(rt, args[0])) bake_node_hide_overlay(node);
            }
            return jsi::Value::undefined();
          }));

  bnObj.setProperty(
      rt_,
      "styleKeyCount",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "styleKeyCount"),
          0,
          [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            return jsi::Value(static_cast<double>(bake_style_key_count()));
          }));

  bnObj.setProperty(
      rt_,
      "styleKeyName",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "styleKeyName"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
            const char *n = bake_style_key_name(static_cast<uint16_t>(args[0].getNumber()));
            return n ? jsi::Value(jsi::String::createFromUtf8(rt, n)) : jsi::Value::null();
          }));

  bnObj.setProperty(
      rt_,
      "tagCount",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "tagCount"),
          0,
          [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            return jsi::Value(static_cast<double>(bake_tag_count()));
          }));

  bnObj.setProperty(
      rt_,
      "tagName",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "tagName"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
            const char *n = bake_tag_name(static_cast<uint32_t>(args[0].getNumber()));
            return n ? jsi::Value(jsi::String::createFromUtf8(rt, n)) : jsi::Value::null();
          }));

  // Host module & view command invokers (direct JSI values, zero JSON)
  bnObj.setProperty(
      rt_,
      "invokeModule",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "invokeModule"),
          3,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2 || !args[0].isString() || !args[1].isString()) {
              throw jsi::JSError(rt, "__bn.invokeModule: module and method required");
            }
            if (!env_.invoke_module) {
              throw jsi::JSError(rt, "Native module host bridge not installed");
            }
            std::string mod = args[0].getString(rt).utf8(rt);
            std::string meth = args[1].getString(rt).utf8(rt);
            bake_jsi_value args_val;
            args_val.kind = BAKE_JSI_ARRAY;
            if (count == 3 && args[2].isObject() && args[2].getObject(rt).isArray(rt)) {
              args_val = jsiToValue(rt, args[2]);
            } else if (count >= 3 && !(count == 3 && (args[2].isUndefined() || args[2].isNull()))) {
              args_val.items.reserve(count - 2);
              for (size_t i = 2; i < count; ++i) {
                args_val.items.push_back(jsiToValue(rt, args[i]));
              }
            }
            uint32_t req_id = nextRequestId();
            bake_jsi_value sync_val;
            std::string err;
            int mode = env_.invoke_module(env_.ctx, req_id, mod.c_str(), meth.c_str(), &args_val, &sync_val, &err);
            if (mode < 0 || !err.empty()) {
              throw jsi::JSError(rt, hostError(rt, err.empty() ? "native module error" : err, ErrorSource::SyncModule));
            }
            if (mode == 2) {
              // Async promise settled later via settlePromise(req_id, ok, value, err)
              jsi::Function promiseCtor = rt.global().getPropertyAsFunction(rt, "Promise");
              return promiseCtor.callAsConstructor(
                  rt,
                  jsi::Function::createFromHostFunction(
                      rt,
                      jsi::PropNameID::forAscii(rt, "executor"),
                      2,
                      [this, req_id](jsi::Runtime &rt2, const jsi::Value &, const jsi::Value *pargs, size_t) -> jsi::Value {
                        pending_promises_[req_id] = PendingPromise{
                            std::make_shared<jsi::Function>(pargs[0].getObject(rt2).getFunction(rt2)),
                            std::make_shared<jsi::Function>(pargs[1].getObject(rt2).getFunction(rt2)),
                            true,
                        };
                        return jsi::Value::undefined();
                      }));
            }
            return valueToJsi(rt, &sync_val);
          }));

  bnObj.setProperty(
      rt_,
      "invokeViewCommand",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "invokeViewCommand"),
          4,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3 || !args[1].isString() || !args[2].isString()) {
              throw jsi::JSError(rt, "__bn.invokeViewCommand: invalid arguments");
            }
            if (!env_.invoke_view_command) {
              throw jsi::JSError(rt, "Native view command bridge not installed");
            }
            double node_key = args[0].isNumber() ? args[0].getNumber() : node_event_key(unwrapNode(rt, args[0]));
            std::string view_name = args[1].getString(rt).utf8(rt);
            std::string cmd_name = args[2].getString(rt).utf8(rt);
            bake_jsi_value args_val;
            args_val.kind = BAKE_JSI_ARRAY;
            if (count == 4 && args[3].isObject() && args[3].getObject(rt).isArray(rt)) {
              args_val = jsiToValue(rt, args[3]);
            } else if (count >= 4 && !(count == 4 && (args[3].isUndefined() || args[3].isNull()))) {
              args_val.items.reserve(count - 3);
              for (size_t i = 3; i < count; ++i) {
                args_val.items.push_back(jsiToValue(rt, args[i]));
              }
            }
            uint32_t req_id = nextRequestId();
            bake_jsi_value sync_val;
            std::string err;
            int mode = env_.invoke_view_command(
                env_.ctx, req_id, node_key, view_name.c_str(), cmd_name.c_str(), &args_val, &sync_val, &err);
            if (!err.empty()) {
              throw jsi::JSError(rt, err);
            }
            if (mode == 2) {
              jsi::Function promiseCtor = rt.global().getPropertyAsFunction(rt, "Promise");
              return promiseCtor.callAsConstructor(
                  rt,
                  jsi::Function::createFromHostFunction(
                      rt,
                      jsi::PropNameID::forAscii(rt, "executor"),
                      2,
                      [this, req_id](jsi::Runtime &rt2, const jsi::Value &, const jsi::Value *pargs, size_t) -> jsi::Value {
                        pending_promises_[req_id] = PendingPromise{
                            std::make_shared<jsi::Function>(pargs[0].getObject(rt2).getFunction(rt2)),
                            std::make_shared<jsi::Function>(pargs[1].getObject(rt2).getFunction(rt2)),
                        };
                        return jsi::Value::undefined();
                      }));
            }
            return valueToJsi(rt, &sync_val);
          }));

  // Host fetch transport hook (direct headers object, zero JSON)
  bnObj.setProperty(
      rt_,
      "fetchStart",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "fetchStart"),
          4,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string url = (count >= 1 && args[0].isString()) ? args[0].getString(rt).utf8(rt) : "";
            std::string method = (count >= 2 && args[1].isString()) ? args[1].getString(rt).utf8(rt) : "GET";
            bake_jsi_value headers_val;
            headers_val.kind = BAKE_JSI_OBJECT;
            if (count >= 3 && args[2].isObject() && !args[2].getObject(rt).isArray(rt)) {
              headers_val = jsiToValue(rt, args[2]);
            }
            std::string body = (count >= 4 && args[3].isString()) ? args[3].getString(rt).utf8(rt) : "";
            uint32_t req_id = nextRequestId();
            jsi::Function promiseCtor = rt.global().getPropertyAsFunction(rt, "Promise");
            jsi::Value promise = promiseCtor.callAsConstructor(
                rt,
                jsi::Function::createFromHostFunction(
                    rt,
                    jsi::PropNameID::forAscii(rt, "executor"),
                    2,
                    [this, req_id](jsi::Runtime &rt2, const jsi::Value &, const jsi::Value *pargs, size_t) -> jsi::Value {
                      pending_fetches_[req_id] = PendingPromise{
                          std::make_shared<jsi::Function>(pargs[0].getObject(rt2).getFunction(rt2)),
                          std::make_shared<jsi::Function>(pargs[1].getObject(rt2).getFunction(rt2)),
                      };
                      return jsi::Value::undefined();
                    }));
            if (env_.fetch_start) {
              env_.fetch_start(env_.ctx, req_id, url.c_str(), method.c_str(), &headers_val, body.c_str());
            } else {
              settleFetch(req_id, 0, nullptr, "", "fetch transport not installed");
            }
            return promise;
          }));

  bnObj.setProperty(
      rt_,
      "invokeHostEvent",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "invokeHostEvent"),
          2,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isString()) return jsi::Value::undefined();
            jsi::String name = args[0].getString(rt);
            jsi::Value payload = (count >= 2) ? jsi::Value(rt, args[1]) : jsi::Value::undefined();
            jsi::Value bnFn = rt.global().getProperty(rt, "__bnHostEvent");
            if (bnFn.isObject() && bnFn.getObject(rt).isFunction(rt)) {
              bnFn.getObject(rt).getFunction(rt).call(rt, name, jsi::Value(rt, payload));
            }
            jsi::Value bakeFn = rt.global().getProperty(rt, "__bakeHostEvent");
            if (bakeFn.isObject() && bakeFn.getObject(rt).isFunction(rt)) {
              bakeFn.getObject(rt).getFunction(rt).call(rt, name, jsi::Value(rt, payload));
            }
            rt.drainMicrotasks();
            return jsi::Value::undefined();
          }));

  // WHATWG URL & form_urlencoded JSI primitives backed by Rust `url` crate (servo/rust-url)
  bnObj.setProperty(
      rt_,
      "urlParse",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "urlParse"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) return jsi::Value::null();
            std::string input = args[0].isString() ? args[0].getString(rt).utf8(rt) : args[0].toString(rt).utf8(rt);
            bool has_base = count >= 2 && !args[1].isUndefined();
            std::string base;
            if (has_base) {
              base = args[1].isString() ? args[1].getString(rt).utf8(rt) : args[1].toString(rt).utf8(rt);
            }
            BakeUrl *u = bake_url_parse(
                reinterpret_cast<const uint8_t *>(input.data()),
                input.size(),
                has_base ? reinterpret_cast<const uint8_t *>(base.data()) : nullptr,
                base.size(),
                has_base ? 1 : 0);
            if (!u) return jsi::Value::null();
            jsi::Object handle(rt);
            handle.setNativeState(rt, std::make_shared<BakeUrlState>(u));
            return handle;
          }));

  bnObj.setProperty(
      rt_,
      "urlGet",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "urlGet"),
          2,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 2) return jsi::String::createFromAscii(rt, "");
            BakeUrl *u = unwrapUrl(rt, args[0]);
            if (!u) return jsi::String::createFromAscii(rt, "");
            uint32_t part = static_cast<uint32_t>(args[1].getNumber());
            uint8_t stack_buf[512];
            size_t need = bake_url_get(u, part, stack_buf, sizeof(stack_buf));
            if (need == 0) return jsi::String::createFromAscii(rt, "");
            if (need <= sizeof(stack_buf)) {
              return jsi::String::createFromUtf8(rt, stack_buf, need);
            }
            std::vector<uint8_t> big(need);
            bake_url_get(u, part, big.data(), big.size());
            return jsi::String::createFromUtf8(rt, big.data(), need);
          }));

  bnObj.setProperty(
      rt_,
      "urlSet",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "urlSet"),
          3,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 3) return jsi::Value(false);
            BakeUrl *u = unwrapUrl(rt, args[0]);
            if (!u) return jsi::Value(false);
            uint32_t part = static_cast<uint32_t>(args[1].getNumber());
            std::string val = args[2].isString() ? args[2].getString(rt).utf8(rt) : args[2].toString(rt).utf8(rt);
            uint8_t ok = bake_url_set(u, part, reinterpret_cast<const uint8_t *>(val.data()), val.size());
            return jsi::Value(ok != 0);
          }));

  bnObj.setProperty(
      rt_,
      "formParse",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "formParse"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string input = (count >= 1 && !args[0].isUndefined())
                                    ? (args[0].isString() ? args[0].getString(rt).utf8(rt) : args[0].toString(rt).utf8(rt))
                                    : std::string();
            uint8_t stack_buf[1024];
            size_t need = bake_url_form_parse(
                reinterpret_cast<const uint8_t *>(input.data()), input.size(), stack_buf, sizeof(stack_buf));
            std::vector<uint8_t> heap_buf;
            const uint8_t *ptr = stack_buf;
            if (need > sizeof(stack_buf)) {
              heap_buf.resize(need);
              bake_url_form_parse(
                  reinterpret_cast<const uint8_t *>(input.data()), input.size(), heap_buf.data(), heap_buf.size());
              ptr = heap_buf.data();
            }
            if (need < 4) return jsi::Array(rt, 0);
            uint32_t pair_count = readU32LE(ptr);
            size_t off = 4;
            jsi::Array out(rt, pair_count);
            for (uint32_t i = 0; i < pair_count && off + 4 <= need; ++i) {
              uint32_t klen = readU32LE(ptr + off);
              off += 4;
              if (off + klen + 4 > need) break;
              jsi::String keyStr = jsi::String::createFromUtf8(rt, ptr + off, klen);
              off += klen;
              uint32_t vlen = readU32LE(ptr + off);
              off += 4;
              if (off + vlen > need) break;
              jsi::String valStr = jsi::String::createFromUtf8(rt, ptr + off, vlen);
              off += vlen;
              jsi::Array pair(rt, 2);
              pair.setValueAtIndex(rt, 0, std::move(keyStr));
              pair.setValueAtIndex(rt, 1, std::move(valStr));
              out.setValueAtIndex(rt, i, std::move(pair));
            }
            return out;
          }));

  bnObj.setProperty(
      rt_,
      "formEncode",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "formEncode"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1 || !args[0].isObject() || !args[0].getObject(rt).isArray(rt)) {
              return jsi::String::createFromAscii(rt, "");
            }
            jsi::Array list = args[0].getObject(rt).asArray(rt);
            size_t n = list.size(rt);
            if (n == 0) return jsi::String::createFromAscii(rt, "");
            std::vector<uint8_t> packed;
            packed.reserve(4 + n * 24);
            appendU32LE(packed, static_cast<uint32_t>(n));
            for (size_t i = 0; i < n; ++i) {
              jsi::Value item = list.getValueAtIndex(rt, i);
              if (!item.isObject() || !item.getObject(rt).isArray(rt)) continue;
              jsi::Array pair = item.getObject(rt).asArray(rt);
              std::string k = pair.size(rt) > 0 ? pair.getValueAtIndex(rt, 0).toString(rt).utf8(rt) : std::string();
              std::string v = pair.size(rt) > 1 ? pair.getValueAtIndex(rt, 1).toString(rt).utf8(rt) : std::string();
              appendU32LE(packed, static_cast<uint32_t>(k.size()));
              packed.insert(packed.end(), k.begin(), k.end());
              appendU32LE(packed, static_cast<uint32_t>(v.size()));
              packed.insert(packed.end(), v.begin(), v.end());
            }
            uint8_t stack_buf[1024];
            size_t need = bake_url_form_encode(packed.data(), packed.size(), stack_buf, sizeof(stack_buf));
            if (need == 0) return jsi::String::createFromAscii(rt, "");
            if (need <= sizeof(stack_buf)) {
              return jsi::String::createFromUtf8(rt, stack_buf, need);
            }
            std::vector<uint8_t> big(need);
            bake_url_form_encode(packed.data(), packed.size(), big.data(), big.size());
            return jsi::String::createFromUtf8(rt, big.data(), need);
          }));

  global.setProperty(rt_, "__bn", std::move(bnObj));

  // RC-8: Synchronous CSS font text measurement for @bake-native/core (`measureText` / Pretext)
  global.setProperty(
      rt_,
      "__bakeMeasureText",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "__bakeMeasureText"),
          2,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string font_str = (count >= 1 && args[0].isString()) ? args[0].getString(rt).utf8(rt) : "";
            std::string text = (count >= 2 && args[1].isString()) ? args[1].getString(rt).utf8(rt) : "";
            float font_size = 16.0f;
            uint16_t font_weight = 400;
            bool italic = false;
            std::string families;
            if (!parseCssFontShorthand(font_str, &font_size, &font_weight, &italic, &families)) {
              throw jsi::JSError(
                  rt,
                  "measureText: \"" + font_str +
                      "\" is not a CSS font shorthand (a size then a family, such as 16px Inter)");
            }
            if (text.empty()) {
              return jsi::Value(0.0);
            }
            // In the font's own families, as the core lays the text out (Canvas measures with
            // the font the page draws with).
            float out_w = 0.0f;
            bake_doc_measure_font_text(
                doc_,
                families.data(),
                families.size(),
                italic ? 1 : 0,
                text.data(),
                text.size(),
                font_size,
                font_weight,
                &out_w);
            return jsi::Value(static_cast<double>(out_w));
          }));

  // Capture ECMAScript ToNumber (`+x`) helper once at init so timers reject BigInt/Symbol
  // (including boxed/valueOf BigInt) and resist globalThis.Number mutation.
  std::shared_ptr<jsi::Function> toNumberFn;
  {
    jsi::Value fnVal = rt_.evaluateJavaScript(
        std::make_shared<jsi::StringBuffer>("(function(x){return +x;})"), "bake_to_number.js");
    if (fnVal.isObject() && fnVal.getObject(rt_).isFunction(rt_)) {
      toNumberFn = std::make_shared<jsi::Function>(fnVal.getObject(rt_).getFunction(rt_));
    }
  }

  // Timers: setTimeout / clearTimeout / setInterval / clearInterval (with variadic ...args)
  auto makeTimerSetter = [this, toNumberFn](const char *name, bool repeat) {
    std::string fnName(name);
    return jsi::Function::createFromHostFunction(
        rt_,
        jsi::PropNameID::forAscii(rt_, name),
        1,
        [this, repeat, fnName, toNumberFn](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          if (count < 1) {
            throw makeTypeError(
                rt, "Failed to execute '" + fnName + "': 1 argument required, but only 0 present.");
          }
          if (!args[0].isObject() || !args[0].getObject(rt).isFunction(rt)) {
            throw makeTypeError(
                rt, "Failed to execute '" + fnName + "': parameter 1 is not of type 'Function'.");
          }
          double delay = 0.0;
          if (count >= 2 && !args[1].isUndefined()) {
            double d = toJsNumber(rt, args[1], toNumberFn.get());
            if (std::isfinite(d) && d > 0.0 && d <= 2147483647.0) {
              delay = d;
            }
          }
          if (next_timer_id_ == 0) ++next_timer_id_;
          uint32_t id = next_timer_id_++;
          if (next_timer_id_ == 0) ++next_timer_id_;
          TimerEntry entry;
          entry.fn = std::make_shared<jsi::Function>(args[0].getObject(rt).getFunction(rt));
          entry.repeat = repeat;
          if (count > 2) {
            entry.args.reserve(count - 2);
            for (size_t i = 2; i < count; ++i) {
              entry.args.emplace_back(rt, args[i]);
            }
          }
          timers_.emplace(id, std::move(entry));
          if (env_.schedule_timeout) {
            env_.schedule_timeout(env_.ctx, id, delay, repeat ? 1 : 0);
          }
          return jsi::Value(static_cast<double>(id));
        });
  };
  auto clearTimerFn = [this, toNumberFn](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
    if (count >= 1 && !args[0].isUndefined() && !args[0].isNull()) {
      double d = toJsNumber(rt, args[0], toNumberFn.get());
      if (std::isfinite(d) && d > 0.0 &&
          d <= static_cast<double>(std::numeric_limits<uint32_t>::max()) &&
          std::floor(d) == d) {
        uint32_t id = static_cast<uint32_t>(d);
        timers_.erase(id);
        if (env_.cancel_timeout) env_.cancel_timeout(env_.ctx, id);
      }
    }
    return jsi::Value::undefined();
  };
  global.setProperty(rt_, "setTimeout", makeTimerSetter("setTimeout", false));
  global.setProperty(rt_, "setInterval", makeTimerSetter("setInterval", true));
  global.setProperty(rt_, "clearTimeout", jsi::Function::createFromHostFunction(rt_, jsi::PropNameID::forAscii(rt_, "clearTimeout"), 0, clearTimerFn));
  global.setProperty(rt_, "clearInterval", jsi::Function::createFromHostFunction(rt_, jsi::PropNameID::forAscii(rt_, "clearInterval"), 0, clearTimerFn));

  // requestAnimationFrame / cancelAnimationFrame
  global.setProperty(
      rt_,
      "requestAnimationFrame",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "requestAnimationFrame"),
          1,
          [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) {
              throw makeTypeError(
                  rt, "Failed to execute 'requestAnimationFrame': 1 argument required, but only 0 present.");
            }
            if (!args[0].isObject() || !args[0].getObject(rt).isFunction(rt)) {
              throw makeTypeError(
                  rt, "Failed to execute 'requestAnimationFrame': parameter 1 is not of type 'Function'.");
            }
            if (next_raf_id_ == 0) ++next_raf_id_;
            uint32_t id = next_raf_id_++;
            if (next_raf_id_ == 0) ++next_raf_id_;
            rafs_[id] = std::make_shared<jsi::Function>(args[0].getObject(rt).getFunction(rt));
            if (env_.request_raf) env_.request_raf(env_.ctx, id);
            return jsi::Value(static_cast<double>(id));
          }));
  global.setProperty(
      rt_,
      "cancelAnimationFrame",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "cancelAnimationFrame"),
          1,
          [this, toNumberFn](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count >= 1 && !args[0].isUndefined() && !args[0].isNull()) {
              double d = toJsNumber(rt, args[0], toNumberFn.get());
              if (std::isfinite(d) && d > 0.0 &&
                  d <= static_cast<double>(std::numeric_limits<uint32_t>::max()) &&
                  std::floor(d) == d) {
                uint32_t id = static_cast<uint32_t>(d);
                rafs_.erase(id);
                if (env_.cancel_raf) env_.cancel_raf(env_.ctx, id);
              }
            }
            return jsi::Value::undefined();
          }));

  // performance.now() and performance.timeOrigin
  const double epoch_now_ms = std::chrono::duration<double, std::milli>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  const auto steady_origin = std::chrono::steady_clock::now();
  const double initial_now_ms = env_.now_ms ? env_.now_ms(env_.ctx) : 0.0;
  const double time_origin_ms = epoch_now_ms - initial_now_ms;
  jsi::Object perf(rt_);
  perf.setProperty(rt_, "timeOrigin", jsi::Value(time_origin_ms));
  perf.setProperty(
      rt_,
      "now",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "now"),
          0,
          [this, steady_origin](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            if (env_.now_ms) {
              return jsi::Value(env_.now_ms(env_.ctx));
            }
            double t = std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - steady_origin).count();
            return jsi::Value(t);
          }));
  global.setProperty(rt_, "performance", std::move(perf));

  // globalThis.structuredClone(value, options?)
  global.setProperty(
      rt_,
      "structuredClone",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "structuredClone"),
          1,
          [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            if (count < 1) {
              throw makeTypeError(
                  rt, "Failed to execute 'structuredClone': 1 argument required, but only 0 present.");
            }
            const jsi::Value *options = (count >= 2 && !args[1].isUndefined()) ? &args[1] : nullptr;
            CloneGraph graph = structuredCloneSerialize(rt, args[0], options, /*allow_array_transfer=*/false);
            return structuredCloneDeserialize(rt, graph);
          }));

  // Capture intrinsic %TypedArray%.prototype getters and ArrayBuffer.isView at init to prevent spoofing.
  jsi::Object objectCtor = global.getPropertyAsObject(rt_, "Object");
  jsi::Object symCtor = global.getPropertyAsObject(rt_, "Symbol");
  jsi::Value toStringTagSym = symCtor.getProperty(rt_, "toStringTag");
  std::shared_ptr<jsi::Function> typedArrayTagGetter;
  std::shared_ptr<jsi::Function> typedArrayByteLengthGetter;
  std::shared_ptr<jsi::Function> typedArrayByteOffsetGetter;
  std::shared_ptr<jsi::Function> typedArrayBufferGetter;
  std::shared_ptr<jsi::Function> abIsViewFn;
  {
    jsi::Value abCtorVal = global.getProperty(rt_, "ArrayBuffer");
    if (abCtorVal.isObject()) {
      jsi::Value isViewVal = abCtorVal.getObject(rt_).getProperty(rt_, "isView");
      if (isViewVal.isObject() && isViewVal.getObject(rt_).isFunction(rt_)) {
        abIsViewFn = std::make_shared<jsi::Function>(isViewVal.getObject(rt_).getFunction(rt_));
      }
    }
    jsi::Value u8Ctor = global.getProperty(rt_, "Uint8Array");
    if (u8Ctor.isObject()) {
      jsi::Value u8Proto = u8Ctor.getObject(rt_).getProperty(rt_, "prototype");
      if (u8Proto.isObject()) {
        jsi::Value taProto = objectCtor.getPropertyAsFunction(rt_, "getPrototypeOf").call(rt_, u8Proto);
        if (taProto.isObject()) {
          jsi::Function gopd = objectCtor.getPropertyAsFunction(rt_, "getOwnPropertyDescriptor");
          auto captureGetter = [&](const jsi::Value &key) -> std::shared_ptr<jsi::Function> {
            jsi::Value desc = gopd.callWithThis(rt_, objectCtor, taProto, key);
            if (desc.isObject()) {
              jsi::Value getter = desc.getObject(rt_).getProperty(rt_, "get");
              if (getter.isObject() && getter.getObject(rt_).isFunction(rt_)) {
                return std::make_shared<jsi::Function>(getter.getObject(rt_).getFunction(rt_));
              }
            }
            return nullptr;
          };
          if (toStringTagSym.isSymbol()) {
            typedArrayTagGetter = captureGetter(toStringTagSym);
          }
          typedArrayByteLengthGetter = captureGetter(jsi::String::createFromAscii(rt_, "byteLength"));
          typedArrayByteOffsetGetter = captureGetter(jsi::String::createFromAscii(rt_, "byteOffset"));
          typedArrayBufferGetter = captureGetter(jsi::String::createFromAscii(rt_, "buffer"));
        }
      }
    }
  }

  // crypto.getRandomValues + crypto.randomUUID (W3C Web Crypto over OS CSPRNG)
  // Methods live on a prototype with Symbol.toStringTag = 'Crypto' (matching Chromium and
  // allowing bake-prelude.js traps to shadow them as own properties during baking).
  jsi::Object cryptoProto(rt_);
  cryptoProto.setProperty(
      rt_,
      "getRandomValues",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "getRandomValues"),
          1,
          [typedArrayTagGetter, typedArrayByteLengthGetter, typedArrayByteOffsetGetter,
           typedArrayBufferGetter, abIsViewFn](
              jsi::Runtime &rt, const jsi::Value &thisVal, const jsi::Value *args, size_t count) -> jsi::Value {
            if (!thisVal.isObject() || !thisVal.getObject(rt).hasNativeState<CryptoBrandState>(rt)) {
              throw makeTypeError(rt, "Illegal invocation");
            }
            if (count < 1) {
              throw makeTypeError(
                  rt, "Failed to execute 'getRandomValues' on 'Crypto': 1 argument required, but only 0 present.");
            }
            jsi::Value viewCheck = abIsViewFn
                ? abIsViewFn->call(rt, args[0])
                : rt.global().getPropertyAsObject(rt, "ArrayBuffer").getPropertyAsFunction(rt, "isView").call(rt, args[0]);
            if (!viewCheck.isBool() || !viewCheck.getBool()) {
              throw makeTypeError(
                  rt, "Failed to execute 'getRandomValues' on 'Crypto': parameter 1 is not of type 'ArrayBufferView'.");
            }
            jsi::Object view = args[0].getObject(rt);
            std::string tag;
            if (typedArrayTagGetter) {
              jsi::Value tagVal = typedArrayTagGetter->callWithThis(rt, view);
              if (tagVal.isString()) tag = tagVal.getString(rt).utf8(rt);
            }
            if (!isIntegerTypedArrayTag(tag)) {
              std::string kind = (tag.empty() || tag == "DataView") ? "DataView" : tag;
              if (kind.size() > 5 && kind.compare(kind.size() - 5, 5, "Array") == 0) {
                kind.resize(kind.size() - 5);
              }
              throw makeDOMException(
                  rt,
                  "Failed to execute 'getRandomValues' on 'Crypto': The provided ArrayBufferView is of type '" +
                      kind + "', which is not an integer array type.",
                  "TypeMismatchError");
            }
            jsi::Value lenVal = typedArrayByteLengthGetter
                ? typedArrayByteLengthGetter->callWithThis(rt, view)
                : view.getProperty(rt, "byteLength");
            if (!lenVal.isNumber() || !std::isfinite(lenVal.getNumber()) || lenVal.getNumber() < 0.0) {
              throw makeTypeError(rt, "Failed to execute 'getRandomValues' on 'Crypto': invalid byteLength.");
            }
            double raw_len = lenVal.getNumber();
            if (raw_len > 65536.0) {
              throw makeDOMException(
                  rt,
                  "Failed to execute 'getRandomValues' on 'Crypto': The ArrayBufferView's byte length (" +
                      std::to_string(static_cast<uint64_t>(raw_len)) +
                      ") exceeds the number of bytes of entropy available via this API (65536).",
                  "QuotaExceededError");
            }
            size_t byte_len = static_cast<size_t>(raw_len);
            if (byte_len > 0) {
              jsi::Value bufVal = typedArrayBufferGetter
                  ? typedArrayBufferGetter->callWithThis(rt, view)
                  : view.getProperty(rt, "buffer");
              if (!bufVal.isObject() || !bufVal.getObject(rt).isArrayBuffer(rt)) {
                throw makeTypeError(rt, "Failed to execute 'getRandomValues' on 'Crypto': invalid buffer.");
              }
              jsi::ArrayBuffer ab = bufVal.getObject(rt).getArrayBuffer(rt);
              jsi::Value offVal = typedArrayByteOffsetGetter
                  ? typedArrayByteOffsetGetter->callWithThis(rt, view)
                  : view.getProperty(rt, "byteOffset");
              if (!offVal.isNumber() || !std::isfinite(offVal.getNumber()) || offVal.getNumber() < 0.0) {
                throw makeTypeError(rt, "Failed to execute 'getRandomValues' on 'Crypto': invalid byteOffset.");
              }
              size_t byte_off = static_cast<size_t>(offVal.getNumber());
              size_t ab_size = ab.size(rt);
              if (!ab.detached(rt) && byte_off <= ab_size && byte_len <= ab_size - byte_off) {
                if (!fillRandomBytes(ab.data(rt) + byte_off, byte_len)) {
                  throw jsi::JSError(rt, "Failed to execute 'getRandomValues' on 'Crypto': CSPRNG failure.");
                }
              }
            }
            return jsi::Value(rt, view);
          }));
  cryptoProto.setProperty(
      rt_,
      "randomUUID",
      jsi::Function::createFromHostFunction(
          rt_,
          jsi::PropNameID::forAscii(rt_, "randomUUID"),
          0,
          [](jsi::Runtime &rt, const jsi::Value &thisVal, const jsi::Value *, size_t) -> jsi::Value {
            if (!thisVal.isObject() || !thisVal.getObject(rt).hasNativeState<CryptoBrandState>(rt)) {
              throw makeTypeError(rt, "Illegal invocation");
            }
            uint8_t b[16];
            if (!fillRandomBytes(b, 16)) {
              throw jsi::JSError(rt, "Failed to execute 'randomUUID' on 'Crypto': CSPRNG failure.");
            }
            b[6] = (b[6] & 0x0f) | 0x40;
            b[8] = (b[8] & 0x3f) | 0x80;
            char out[37];
            std::snprintf(
                out,
                sizeof(out),
                "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
                b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
                b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
            return jsi::String::createFromUtf8(rt, out);
          }));
  if (toStringTagSym.isSymbol()) {
    jsi::Object tagDesc(rt_);
    tagDesc.setProperty(rt_, "value", jsi::String::createFromAscii(rt_, "Crypto"));
    tagDesc.setProperty(rt_, "configurable", true);
    objectCtor.getPropertyAsFunction(rt_, "defineProperty")
        .call(rt_, cryptoProto, toStringTagSym, tagDesc);
  }
  jsi::Object cryptoObj(rt_);
  cryptoObj.setNativeState(rt_, std::make_shared<CryptoBrandState>());
  objectCtor.getPropertyAsFunction(rt_, "setPrototypeOf").call(rt_, cryptoObj, cryptoProto);
  global.setProperty(rt_, "crypto", std::move(cryptoObj));

  // console.{log, debug, info, warn, error}
  jsi::Object consoleObj(rt_);
  auto makeLogFn = [this](const char *name, int level) {
    return jsi::Function::createFromHostFunction(
        rt_,
        jsi::PropNameID::forAscii(rt_, name),
        1,
        [this, level](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          if (env_.console_log) {
            std::string msg;
            for (size_t i = 0; i < count; ++i) {
              if (i > 0) msg.push_back(' ');
              msg += consoleArgText(rt, args[i], valueToLogString);
            }
            env_.console_log(env_.ctx, level, msg.c_str());
          }
          return jsi::Value::undefined();
        });
  };
  consoleObj.setProperty(rt_, "log", makeLogFn("log", 0));
  consoleObj.setProperty(rt_, "debug", makeLogFn("debug", 0));
  consoleObj.setProperty(rt_, "info", makeLogFn("info", 0));
  consoleObj.setProperty(rt_, "warn", makeLogFn("warn", 1));
  consoleObj.setProperty(rt_, "error", makeLogFn("error", 2));
  global.setProperty(rt_, "console", std::move(consoleObj));
  installConsoleFormat(rt_);

  // Bootstrap standard Web globals (DOMException, AbortSignal/AbortController, Rust-backed
  // URL/URLSearchParams, queueMicrotask fallback, minimal fetch, native Proxy, host event bus).
  // Split across std::string chunks to stay well under MSVC's 16,380-byte literal limit (C2026).
  std::string bootstrap_js = std::string(R"JS(
    (function(g) {
      var def = function(name, value) {
        if (typeof g[name] === 'undefined') {
          Object.defineProperty(g, name, { value: value, writable: true, configurable: true, enumerable: false });
        }
      };

      var hasOwn = Object.prototype.hasOwnProperty;

      if (typeof g.queueMicrotask !== 'function') {
        var resolvedPromise = Promise.resolve();
        var promiseThen = Promise.prototype.then;
        g.queueMicrotask = function queueMicrotask(fn) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'queueMicrotask': 1 argument required, but only 0 present.");
          }
          if (typeof fn !== 'function') {
            throw new TypeError("Failed to execute 'queueMicrotask': parameter 1 is not of type 'Function'.");
          }
          promiseThen.call(resolvedPromise, function() {
            try { fn(); } catch (e) { console.error('Uncaught', e && e.stack ? e.stack : String(e)); }
          });
        };
      }

      if (typeof g.DOMException === 'undefined') {
        var DE = Symbol('bake.domex');
        var DOM_CODES = Object.assign(Object.create(null), {
          IndexSizeError: 1, HierarchyRequestError: 3, WrongDocumentError: 4, InvalidCharacterError: 5,
          NoModificationAllowedError: 7, NotFoundError: 8, NotSupportedError: 9, InUseAttributeError: 10,
          InvalidStateError: 11, SyntaxError: 12, InvalidModificationError: 13, NamespaceError: 14,
          InvalidAccessError: 15, TypeMismatchError: 17, SecurityError: 18, NetworkError: 19,
          AbortError: 20, URLMismatchError: 21, QuotaExceededError: 22, TimeoutError: 23,
          InvalidNodeTypeError: 24, DataCloneError: 25
        });
        var DOM_CONSTS = [
          ['INDEX_SIZE_ERR', 1], ['DOMSTRING_SIZE_ERR', 2], ['HIERARCHY_REQUEST_ERR', 3],
          ['WRONG_DOCUMENT_ERR', 4], ['INVALID_CHARACTER_ERR', 5], ['NO_DATA_ALLOWED_ERR', 6],
          ['NO_MODIFICATION_ALLOWED_ERR', 7], ['NOT_FOUND_ERR', 8], ['NOT_SUPPORTED_ERR', 9],
          ['INUSE_ATTRIBUTE_ERR', 10], ['INVALID_STATE_ERR', 11], ['SYNTAX_ERR', 12],
          ['INVALID_MODIFICATION_ERR', 13], ['NAMESPACE_ERR', 14], ['INVALID_ACCESS_ERR', 15],
          ['VALIDATION_ERR', 16], ['TYPE_MISMATCH_ERR', 17], ['SECURITY_ERR', 18],
          ['NETWORK_ERR', 19], ['ABORT_ERR', 20], ['URL_MISMATCH_ERR', 21],
          ['QUOTA_EXCEEDED_ERR', 22], ['TIMEOUT_ERR', 23], ['INVALID_NODE_TYPE_ERR', 24],
          ['DATA_CLONE_ERR', 25]
        ];
        var getDeState = function(self) {
          if (self == null || typeof self !== 'object' || !hasOwn.call(self, DE)) {
            throw new TypeError('Illegal invocation');
          }
          return self[DE];
        };
        class DOMException extends Error {
          constructor(message = '', name = 'Error') {
            var msg = `${message}`;
            var errName = 'Error';
            var hasCause = false;
            var cause;
            if (name !== null && typeof name === 'object') {
              errName = name.name === undefined ? 'Error' : `${name.name}`;
              if ('cause' in name) {
                hasCause = true;
                cause = name.cause;
              }
            } else {
              errName = `${name}`;
            }
            super();
            Object.defineProperty(this, DE, {
              value: { message: msg, name: errName },
              writable: false,
              enumerable: false,
              configurable: false
            });
            if (hasCause) {
              Object.defineProperty(this, 'cause', {
                value: cause,
                writable: true,
                enumerable: false,
                configurable: true
              });
            }
          }
        }
        Object.defineProperties(DOMException.prototype, {
          name: { get: function() { return getDeState(this).name; }, enumerable: true, configurable: true },
          message: { get: function() { return getDeState(this).message; }, enumerable: true, configurable: true },
          code: { get: function() { return DOM_CODES[getDeState(this).name] || 0; }, enumerable: true, configurable: true }
        });
        for (var ci = 0; ci < DOM_CONSTS.length; ci++) {
          var cd = { value: DOM_CONSTS[ci][1], enumerable: true, writable: false, configurable: false };
          Object.defineProperty(DOMException, DOM_CONSTS[ci][0], cd);
          Object.defineProperty(DOMException.prototype, DOM_CONSTS[ci][0], cd);
        }
        Object.defineProperty(DOMException.prototype, Symbol.toStringTag, { value: 'DOMException', configurable: true });
        def('DOMException', DOMException);
      }

      if (typeof g.AbortSignal === 'undefined' && typeof g.AbortController === 'undefined') {
        var AS = Symbol('bake.abort');
        var KEY = Symbol('AbortSignal');
        function signalAbort(signal, reason) {
          var s = signal[AS];
          if (s.aborted) return;
          s.aborted = true;
          s.reason = reason === undefined
            ? new g.DOMException('signal is aborted without reason', 'AbortError')
            : reason;
          var algos = Array.from(s.algorithms);
          s.algorithms.clear();
          for (var i = 0; i < algos.length; i++) algos[i]();
          signal.dispatchEvent({
            type: 'abort', target: signal, currentTarget: signal,
            bubbles: false, cancelable: false, isTrusted: true, defaultPrevented: false
          });
        }
        class AbortSignal {
          constructor(key) {
            if (key !== KEY) throw new TypeError('Illegal constructor');
            this[AS] = { aborted: false, reason: undefined, listeners: [], algorithms: new Set(), onabort: null };
          }
          get aborted() { return this[AS].aborted; }
          get reason() { return this[AS].reason; }
          get onabort() { return this[AS].onabort; }
          set onabort(fn) { this[AS].onabort = typeof fn === 'function' ? fn : null; }
          throwIfAborted() { if (this[AS].aborted) throw this[AS].reason; }
          addEventListener(type, listener, options) {
            if (type !== 'abort' || listener == null) return;
            var once = typeof options === 'object' && options !== null && !!options.once;
            var list = this[AS].listeners;
            for (var i = 0; i < list.length; i++) if (list[i].fn === listener) return;
            list.push({ fn: listener, once: once });
          }
          removeEventListener(type, listener) {
            if (type !== 'abort') return;
            this[AS].listeners = this[AS].listeners.filter(function(l) { return l.fn !== listener; });
          }
          dispatchEvent(event) {
            var s = this[AS];
            var self = this;
            var call = function(fn) {
              try {
                if (typeof fn === 'function') fn.call(self, event);
                else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(event);
              } catch (e) {
                if (g.console) g.console.error(e && e.stack ? e.stack : String(e));
              }
            };
            if (event && event.type === 'abort' && s.onabort) call(s.onabort);
            var snap = s.listeners.slice();
            for (var i = 0; i < snap.length; i++) {
              if (!event || event.type !== 'abort') continue;
              if (snap[i].once) this.removeEventListener('abort', snap[i].fn);
              call(snap[i].fn);
            }
            return true;
          }
          static abort(reason) {
            var s = new AbortSignal(KEY);
            signalAbort(s, reason);
            return s;
          }
          static timeout(ms) {
            ms = Number(ms);
            if (!(ms >= 0) || ms > Number.MAX_SAFE_INTEGER) {
              throw new TypeError("Failed to execute 'timeout' on 'AbortSignal': Value is outside the 'unsigned long long' value range.");
            }
            var s = new AbortSignal(KEY);
            g.setTimeout(function() { signalAbort(s, new g.DOMException('signal timed out', 'TimeoutError')); }, ms);
            return s;
          }
          static any(signals) {
            var s = new AbortSignal(KEY);
            var list = Array.from(signals);
            for (var i = 0; i < list.length; i++) {
              var t = list[i];
              if (!(t instanceof AbortSignal)) {
                throw new TypeError("Failed to execute 'any' on 'AbortSignal': Failed to convert value to 'AbortSignal'.");
              }
              if (t.aborted) { signalAbort(s, t.reason); return s; }
            }
            for (var j = 0; j < list.length; j++) {
              (function(src) { src[AS].algorithms.add(function() { signalAbort(s, src.reason); }); })(list[j]);
            }
            return s;
          }
        }
        Object.defineProperty(AbortSignal.prototype, Symbol.toStringTag, { value: 'AbortSignal' });
        class AbortController {
          constructor() { this[AS] = new AbortSignal(KEY); }
          get signal() { return this[AS]; }
          abort(reason) { signalAbort(this[AS], reason); }
        }
        Object.defineProperty(AbortController.prototype, Symbol.toStringTag, { value: 'AbortController' });
        def('AbortSignal', AbortSignal);
        def('AbortController', AbortController);
      }
  )JS") + R"JS(
      if (typeof g.URLSearchParams === 'undefined' && typeof g.__bn.formParse === 'function') {
        var USP = Symbol('bake.urlSearchParams');
        var URL_SYM = Symbol('bake.url');
        var noUpdate = function() {};
        var getUsp = function(self) {
          if (self == null || typeof self !== 'object' || !hasOwn.call(self, USP)) {
            throw new TypeError('Illegal invocation');
          }
          return self[USP];
        };
        var getUrl = function(self) {
          if (self == null || typeof self !== 'object' || !hasOwn.call(self, URL_SYM)) {
            throw new TypeError('Illegal invocation');
          }
          return self[URL_SYM];
        };
        var usv = function(v) {
          var s = `${v}`;
          var out = '';
          var start = 0;
          for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c >= 0xD800 && c <= 0xDBFF) {
              if (i + 1 < s.length) {
                var next = s.charCodeAt(i + 1);
                if (next >= 0xDC00 && next <= 0xDFFF) {
                  i++;
                  continue;
                }
              }
              out += s.slice(start, i) + '\uFFFD';
              start = i + 1;
            } else if (c >= 0xDC00 && c <= 0xDFFF) {
              out += s.slice(start, i) + '\uFFFD';
              start = i + 1;
            }
          }
          return start === 0 ? s : out + s.slice(start);
        };
        class URLSearchParams {
          constructor(init) {
            if (init === undefined || init === null) init = '';
            this[USP] = { list: [], update: noUpdate };
            if (init !== null && typeof init === 'object' && hasOwn.call(init, USP)) {
              this[USP].list = init[USP].list.map(function(p) { return [p[0], p[1]]; });
            } else if (init !== null && typeof init === 'object' && typeof init[Symbol.iterator] === 'function') {
              for (var pair of init) {
                var p = Array.from(pair);
                if (p.length !== 2) {
                  throw new TypeError("Failed to construct 'URLSearchParams': Sequence initializer must only contain pair elements");
                }
                this[USP].list.push([usv(p[0]), usv(p[1])]);
              }
            } else if (init !== null && typeof init === 'object') {
              var keys = Object.keys(init);
              for (var i = 0; i < keys.length; i++) {
                this[USP].list.push([usv(keys[i]), usv(init[keys[i]])]);
              }
            } else {
              var s = usv(init);
              if (s.length > 0 && s[0] === '?') s = s.slice(1);
              this[USP].list = s.length > 0 ? g.__bn.formParse(s) : [];
            }
          }
          get size() { return getUsp(this).list.length; }
          append(name, value) {
            var st = getUsp(this);
            if (arguments.length < 2) {
              throw new TypeError("Failed to execute 'append' on 'URLSearchParams': 2 arguments required, but only " + arguments.length + " present.");
            }
            st.list.push([usv(name), usv(value)]);
            st.update();
          }
          delete(name, value) {
            var st = getUsp(this);
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'delete' on 'URLSearchParams': 1 argument required, but only 0 present.");
            }
            name = usv(name);
            var hasVal = value !== undefined;
            var val = hasVal ? usv(value) : '';
            st.list = st.list.filter(function(p) { return p[0] !== name || (hasVal && p[1] !== val); });
            st.update();
          }
          get(name) {
            var st = getUsp(this);
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'get' on 'URLSearchParams': 1 argument required, but only 0 present.");
            }
            name = usv(name);
            var list = st.list;
            for (var i = 0; i < list.length; i++) if (list[i][0] === name) return list[i][1];
            return null;
          }
          getAll(name) {
            var st = getUsp(this);
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'getAll' on 'URLSearchParams': 1 argument required, but only 0 present.");
            }
            name = usv(name);
            var out = [];
            var list = st.list;
            for (var i = 0; i < list.length; i++) if (list[i][0] === name) out.push(list[i][1]);
            return out;
          }
          has(name, value) {
            var st = getUsp(this);
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'has' on 'URLSearchParams': 1 argument required, but only 0 present.");
            }
            name = usv(name);
            var hasVal = value !== undefined;
            var val = hasVal ? usv(value) : '';
            var list = st.list;
            for (var i = 0; i < list.length; i++) {
              if (list[i][0] === name && (!hasVal || list[i][1] === val)) return true;
            }
            return false;
          }
          set(name, value) {
            var st = getUsp(this);
            if (arguments.length < 2) {
              throw new TypeError("Failed to execute 'set' on 'URLSearchParams': 2 arguments required, but only " + arguments.length + " present.");
            }
            name = usv(name);
            value = usv(value);
            var list = st.list;
            var idx = -1;
            for (var i = 0; i < list.length; i++) if (list[i][0] === name) { idx = i; break; }
            if (idx < 0) list.push([name, value]);
            else {
              list[idx][1] = value;
              st.list = list.filter(function(p, j) { return j <= idx || p[0] !== name; });
            }
            st.update();
          }
          sort() {
            var st = getUsp(this);
            st.list = st.list
              .map(function(p, i) { return [p, i]; })
              .sort(function(a, b) { return a[0][0] < b[0][0] ? -1 : a[0][0] > b[0][0] ? 1 : a[1] - b[1]; })
              .map(function(x) { return x[0]; });
            st.update();
          }
          forEach(fn, thisArg) {
            var st = getUsp(this);
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'forEach' on 'URLSearchParams': 1 argument required, but only 0 present.");
            }
            if (typeof fn !== 'function') {
              throw new TypeError("Failed to execute 'forEach' on 'URLSearchParams': parameter 1 is not of type 'Function'.");
            }
            var snap = st.list.slice();
            for (var i = 0; i < snap.length; i++) fn.call(thisArg, snap[i][1], snap[i][0], this);
          }
          entries() {
            var st = getUsp(this);
            return (function*() {
              var list = st.list;
              for (var i = 0; i < list.length; i++) yield [list[i][0], list[i][1]];
            })();
          }
          keys() {
            var st = getUsp(this);
            return (function*() {
              var list = st.list;
              for (var i = 0; i < list.length; i++) yield list[i][0];
            })();
          }
          values() {
            var st = getUsp(this);
            return (function*() {
              var list = st.list;
              for (var i = 0; i < list.length; i++) yield list[i][1];
            })();
          }
          [Symbol.iterator]() { return this.entries(); }
          toString() { return g.__bn.formEncode(getUsp(this).list); }
        }
        Object.defineProperty(URLSearchParams.prototype, Symbol.toStringTag, { value: 'URLSearchParams' });
        def('URLSearchParams', URLSearchParams);

        var makeUrlFromHandle = function(target, h) {
          var params = new URLSearchParams(g.__bn.urlGet(h, 9));
          params[USP].update = function() {
            g.__bn.urlSet(h, 9, params.toString());
          };
          target[URL_SYM] = { h: h, params: params };
          return target;
        };
        class URL {
          constructor(url, base) {
            if (arguments.length < 1) {
              throw new TypeError("Failed to construct 'URL': 1 argument required, but only 0 present.");
            }
            var uStr = usv(url);
            var h = base === undefined
              ? g.__bn.urlParse(uStr)
              : g.__bn.urlParse(uStr, usv(base));
            if (h === null) {
              throw new TypeError("Failed to construct 'URL': Invalid URL '" + uStr + "'");
            }
            makeUrlFromHandle(this, h);
          }
          static canParse(url, base) {
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'canParse' on 'URL': 1 argument required, but only 0 present.");
            }
            var uStr = usv(url);
            var h = base === undefined
              ? g.__bn.urlParse(uStr)
              : g.__bn.urlParse(uStr, usv(base));
            return h !== null;
          }
          static parse(url, base) {
            if (arguments.length < 1) {
              throw new TypeError("Failed to execute 'parse' on 'URL': 1 argument required, but only 0 present.");
            }
            var uStr = usv(url);
            var h = base === undefined
              ? g.__bn.urlParse(uStr)
              : g.__bn.urlParse(uStr, usv(base));
            if (h === null) return null;
            return makeUrlFromHandle(Object.create(URL.prototype), h);
          }
          get href() { return g.__bn.urlGet(getUrl(this).h, 0); }
          set href(v) {
            var st = getUrl(this);
            var s = usv(v);
            if (!g.__bn.urlSet(st.h, 0, s)) {
              throw new TypeError("Failed to set the 'href' property on 'URL': Invalid URL '" + s + "'");
            }
            var q = g.__bn.urlGet(st.h, 9);
            st.params[USP].list = q.length > 1 ? g.__bn.formParse(q.slice(1)) : [];
          }
          get origin() { return g.__bn.urlGet(getUrl(this).h, 1); }
          get protocol() { return g.__bn.urlGet(getUrl(this).h, 2); }
          set protocol(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 2, usv(v)); }
          get username() { return g.__bn.urlGet(getUrl(this).h, 3); }
          set username(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 3, usv(v)); }
          get password() { return g.__bn.urlGet(getUrl(this).h, 4); }
          set password(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 4, usv(v)); }
          get host() { return g.__bn.urlGet(getUrl(this).h, 5); }
          set host(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 5, usv(v)); }
          get hostname() { return g.__bn.urlGet(getUrl(this).h, 6); }
          set hostname(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 6, usv(v)); }
          get port() { return g.__bn.urlGet(getUrl(this).h, 7); }
          set port(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 7, usv(v)); }
          get pathname() { return g.__bn.urlGet(getUrl(this).h, 8); }
          set pathname(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 8, usv(v)); }
          get search() { return g.__bn.urlGet(getUrl(this).h, 9); }
          set search(v) {
            var st = getUrl(this);
            var s = usv(v);
            g.__bn.urlSet(st.h, 9, s);
            var q = g.__bn.urlGet(st.h, 9);
            st.params[USP].list = q.length > 1 ? g.__bn.formParse(q.slice(1)) : [];
          }
          get searchParams() { return getUrl(this).params; }
          get hash() { return g.__bn.urlGet(getUrl(this).h, 10); }
          set hash(v) { var st = getUrl(this); g.__bn.urlSet(st.h, 10, usv(v)); }
          toString() { return this.href; }
          toJSON() { return this.href; }
        }
        Object.defineProperty(URL.prototype, Symbol.toStringTag, { value: 'URL' });
        def('URL', URL);
      }
  )JS" + R"JS(
      if (typeof g.fetch !== 'function') {
        g.fetch = function(url, init) {
          init = init || {};
          if (init.signal && init.signal.aborted) {
            return Promise.reject(init.signal.reason || new g.DOMException('The operation was aborted.', 'AbortError'));
          }
          var method = init.method ? String(init.method).toUpperCase() : 'GET';
          var headers = (init.headers && typeof init.headers === 'object') ? init.headers : {};
          var body = init.body != null ? String(init.body) : '';
          return __bn.fetchStart(String(url), method, headers, body).then(function(res) {
            return {
              status: res.status,
              ok: res.status >= 200 && res.status < 300,
              headers: res.headers || {},
              text: function() { return Promise.resolve(res.body || ''); },
              json: function() { return Promise.resolve(JSON.parse(res.body || 'null')); },
            };
          });
        };
      }

      if (typeof g.native === 'undefined') {
        var isNativeKey = function(k) {
          return typeof k === 'string' && k !== 'then' && k !== 'toJSON' && k !== '$$typeof';
        };
        var viewCache = {};
        var viewsProxy = new Proxy({}, {
          has: function(_, viewName) { return isNativeKey(viewName); },
          getOwnPropertyDescriptor: function(_, viewName) {
            return isNativeKey(viewName) ? { configurable: true, enumerable: true, writable: true, value: undefined } : undefined;
          },
          get: function(_, viewName) {
            if (!isNativeKey(viewName)) return undefined;
            if (!viewCache[viewName]) {
              viewCache[viewName] = new Proxy({}, {
                has: function(__, cmdName) { return isNativeKey(cmdName); },
                getOwnPropertyDescriptor: function(__, cmdName) {
                  return isNativeKey(cmdName) ? { configurable: true, enumerable: true, writable: true, value: undefined } : undefined;
                },
                get: function(__, cmdName) {
                  if (!isNativeKey(cmdName)) return undefined;
                  return function(nodeOrKey) {
                    var rest = Array.prototype.slice.call(arguments, 1);
                    return __bn.invokeViewCommand(nodeOrKey, viewName, cmdName, rest);
                  };
                }
              });
            }
            return viewCache[viewName];
          }
        });
        var asyncModules = {
          Clipboard: { writeText: 1, readText: 1 },
          Linking: { getInitialURL: 1, canOpenURL: 1, openURL: 1, openSettings: 1, openNotificationSettings: 1 },
          Share: { share: 1 }
        };
        var modCache = {};
        g.native = new Proxy({ $views: viewsProxy }, {
          has: function(target, modName) {
            return modName === '$views' || isNativeKey(modName);
          },
          getOwnPropertyDescriptor: function(_, modName) {
            return (modName === '$views' || isNativeKey(modName))
              ? { configurable: true, enumerable: true, writable: true, value: undefined }
              : undefined;
          },
          get: function(target, modName) {
            if (modName === '$views') return target.$views;
            if (!isNativeKey(modName)) return undefined;
            if (!modCache[modName]) {
              var modAsync = asyncModules[modName] || null;
              modCache[modName] = new Proxy({}, {
                has: function(__, methodName) { return isNativeKey(methodName); },
                getOwnPropertyDescriptor: function(__, methodName) {
                  return isNativeKey(methodName) ? { configurable: true, enumerable: true, writable: true, value: undefined } : undefined;
                },
                get: function(__, methodName) {
                  if (!isNativeKey(methodName)) return undefined;
                  var isAsync = !!(modAsync && modAsync[methodName]);
                  return function() {
                    var args = Array.prototype.slice.call(arguments);
                    if (isAsync) {
                      try {
                        return Promise.resolve(__bn.invokeModule(modName, methodName, args));
                      } catch (err) {
                        return Promise.reject(err);
                      }
                    }
                    return __bn.invokeModule(modName, methodName, args);
                  };
                }
              });
            }
            return modCache[modName];
          }
        });
      }

      if (typeof g.__bnHostListeners === 'undefined') {
        g.__bnHostListeners = Object.create(null);
        g.__bnHostEvent = function(name, payload) {
          var list = g.__bnHostListeners[name];
          if (!list || !list.length) return;
          for (var i = 0; i < list.length; i++) list[i](payload);
        };
      }
    })(globalThis);
  )JS";
  rt_.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(bootstrap_js)), "bake_bootstrap.js");
  rt_.drainMicrotasks();

  WorkerManagerConfig wcfg;
  wcfg.load_chunk = [this](const char *chunk_id,
                           std::shared_ptr<const jsi::Buffer> *out_buf,
                           std::string *out_error) -> int {
    if (!env_.load_chunk) {
      if (out_error) *out_error = "worker script loader unavailable";
      return -1;
    }
    return env_.load_chunk(env_.ctx, chunk_id, out_buf, out_error);
  };
  wcfg.wake_main = [this]() {
    if (env_.wake_main) {
      env_.wake_main(env_.ctx);
    }
  };
  wcfg.console_log = [this](int level, const char *msg) {
    if (env_.console_log) {
      env_.console_log(env_.ctx, level, msg);
    }
  };
  worker_manager_ = std::make_unique<WorkerManager>(std::move(wcfg));
  worker_manager_->install(rt_);
  rt_.drainMicrotasks();
}

void JsiBridge::evalBundle(const uint8_t *bytes, size_t len, const std::string &source_url) {
  auto buf = std::make_shared<OwnedBuffer>(bytes, len);
  rt_.evaluateJavaScript(buf, source_url);
  rt_.drainMicrotasks();
}

int JsiBridge::dispatchEvent(bake_node *node, const char *type, double payload, const bake_jsi_value *extra) {
  if (!type || type[0] == '\0') {
    return 0;
  }
  jsi::Value fnVal = rt_.global().getProperty(rt_, "__bnDispatch");
  if (!fnVal.isObject() || !fnVal.getObject(rt_).isFunction(rt_)) {
    return 0;
  }
  jsi::Function fn = fnVal.getObject(rt_).getFunction(rt_);
  jsi::Value extraVal = valueToJsi(rt_, extra);
  jsi::Value res = fn.call(
      rt_,
      jsi::Value(node_event_key(node)),
      jsi::String::createFromUtf8(rt_, type),
      jsi::Value(payload),
      extraVal);
  rt_.drainMicrotasks();
  if (res.isNumber()) {
    return static_cast<int>(res.getNumber());
  }
  if (res.isBool()) {
    return res.getBool() ? 1 : 0;
  }
  return 0;
}

void JsiBridge::dispatchHostEvent(const char *name, const bake_jsi_value *payload) {
  std::string evName = name ? name : "";
  jsi::Value val = valueToJsi(rt_, payload);

  jsi::Value bnFn = rt_.global().getProperty(rt_, "__bnHostEvent");
  if (bnFn.isObject() && bnFn.getObject(rt_).isFunction(rt_)) {
    bnFn.getObject(rt_).getFunction(rt_).call(
        rt_,
        jsi::String::createFromUtf8(rt_, evName),
        jsi::Value(rt_, val));
  }

  jsi::Value bakeFn = rt_.global().getProperty(rt_, "__bakeHostEvent");
  if (bakeFn.isObject() && bakeFn.getObject(rt_).isFunction(rt_)) {
    bakeFn.getObject(rt_).getFunction(rt_).call(
        rt_,
        jsi::String::createFromUtf8(rt_, evName),
        jsi::Value(rt_, val));
  }

  rt_.drainMicrotasks();
}

bool JsiBridge::dispatchStreamChunk(uint32_t stream_id, const uint8_t *bytes, size_t len) {
  jsi::Value fnVal = rt_.global().getProperty(rt_, "__bnStreamChunk");
  if (!fnVal.isObject() || !fnVal.getObject(rt_).isFunction(rt_)) {
    return false;
  }
  jsi::Function u8Ctor = rt_.global().getPropertyAsFunction(rt_, "Uint8Array");
  jsi::Value u8Val = u8Ctor.callAsConstructor(rt_, static_cast<double>(len));
  if (len > 0 && bytes != nullptr) {
    jsi::Object u8Obj = u8Val.getObject(rt_);
    jsi::ArrayBuffer ab = u8Obj.getProperty(rt_, "buffer").getObject(rt_).getArrayBuffer(rt_);
    if (ab.size(rt_) >= len) {
      std::memcpy(ab.data(rt_), bytes, len);
    }
  }
  fnVal.getObject(rt_).getFunction(rt_).call(rt_, jsi::Value(static_cast<double>(stream_id)), u8Val);
  rt_.drainMicrotasks();
  return true;
}

void JsiBridge::fireTimer(uint32_t id) {
  auto it = timers_.find(id);
  if (it == timers_.end()) return;
  auto fn = it->second.fn;
  bool repeat = it->second.repeat;
  std::vector<jsi::Value> argv;
  argv.reserve(it->second.args.size());
  for (const auto &a : it->second.args) {
    argv.emplace_back(rt_, a);
  }
  if (!repeat) {
    timers_.erase(it);
  }
  MicrotaskDrainGuard guard{rt_};
  if (argv.empty()) {
    fn->call(rt_);
  } else {
    fn->call(rt_, static_cast<const jsi::Value *>(argv.data()), argv.size());
  }
  guard.drainNow();
}

void JsiBridge::fireRaf(uint32_t id, double timestamp_ms) {
  auto it = rafs_.find(id);
  if (it == rafs_.end()) return;
  auto fn = it->second;
  rafs_.erase(it);
  MicrotaskDrainGuard guard{rt_};
  fn->call(rt_, jsi::Value(timestamp_ms));
  guard.drainNow();
}

void JsiBridge::settleFetch(
    uint32_t req_id,
    int status,
    const bake_jsi_value *headers,
    const char *body_utf8,
    const char *error_utf8) {
  auto it = pending_fetches_.find(req_id);
  if (it == pending_fetches_.end()) return;
  auto p = it->second;
  pending_fetches_.erase(it);
  if (error_utf8 && error_utf8[0] != '\0') {
    jsi::Function errCtor = rt_.global().getPropertyAsFunction(rt_, "TypeError");
    jsi::Value errObj = errCtor.callAsConstructor(rt_, jsi::String::createFromUtf8(rt_, error_utf8));
    p.reject->call(rt_, errObj);
  } else {
    jsi::Object res(rt_);
    res.setProperty(rt_, "status", status);
    if (headers && headers->kind == BAKE_JSI_OBJECT) {
      res.setProperty(rt_, "headers", valueToJsi(rt_, headers));
    } else {
      res.setProperty(rt_, "headers", jsi::Object(rt_));
    }
    res.setProperty(rt_, "body", jsi::String::createFromUtf8(rt_, body_utf8 ? body_utf8 : ""));
    p.resolve->call(rt_, std::move(res));
  }
  rt_.drainMicrotasks();
}

void JsiBridge::settlePromise(uint32_t req_id, bool ok, const bake_jsi_value *value, const char *error_utf8) {
  auto it = pending_promises_.find(req_id);
  if (it == pending_promises_.end()) return;
  auto p = it->second;
  pending_promises_.erase(it);
  if (ok) {
    p.resolve->call(rt_, valueToJsi(rt_, value));
  } else {
    std::string msg = "error";
    if (error_utf8 && error_utf8[0] != '\0') {
      msg = error_utf8;
    } else if (value && value->kind == BAKE_JSI_STRING && !value->str.empty()) {
      msg = value->str;
    }
    p.reject->call(rt_, hostError(rt_, msg, p.module ? ErrorSource::AsyncModule : ErrorSource::ViewCommand));
  }
  rt_.drainMicrotasks();
}

size_t JsiBridge::drainWorkerEvents() {
  if (!worker_manager_) return 0;
  return worker_manager_->drainEvents(rt_);
}

} // namespace bake
