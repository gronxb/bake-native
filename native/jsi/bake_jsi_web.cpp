#include "bake_jsi_internal.h"
#include "bake_clone.h"
#include "bake_console_format.h"

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <utility>

#if defined(__ANDROID__) || defined(__APPLE__) || defined(_WIN32) || defined(BAKE_APP_INTL)
#include "bake_intl.h"
#endif

#if defined(BAKE_APP_INTL)
// A GPUI Cargo build archives the generated installer with this bridge. The
// strong reference pulls it in on both MSVC and Apple linkers.
extern "C" void bake_app_install_intl(facebook::jsi::Runtime &, const std::string &,
                                      facebook::jsi::Array &, facebook::jsi::Array &);
#elif defined(__ANDROID__)
#include "bake_intl_accept.h"
#include <dlfcn.h>
#elif defined(__APPLE__)
#include <TargetConditionals.h>
#if TARGET_OS_OSX
#include <dlfcn.h>
#include <mach-o/dyld.h>
#include <unistd.h>
#endif
extern "C" void bake_app_install_intl(facebook::jsi::Runtime &, const std::string &,
                                      facebook::jsi::Array &, facebook::jsi::Array &)
    __attribute__((weak_import));
#endif

#if defined(__APPLE__)
#include <stdlib.h> // arc4random_buf
#elif defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <bcrypt.h>
#pragma comment(lib, "bcrypt.lib")
#else
#include <sys/random.h>
#endif

namespace bake::detail {

namespace jsi = facebook::jsi;

namespace {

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

} // namespace

void installIntl(jsi::Runtime &rt) {
#if defined(BAKE_APP_INTL)
  intl::bind(rt, [](jsi::Runtime &, const std::string &) -> intl::Found { return {bake_app_install_intl}; });
#elif defined(__ANDROID__) || defined(__APPLE__) || defined(_WIN32)
  // Only bundles with extensions call this. Keep any dynamically loaded Intl library
  // resident while a runtime may still own its host functions and finalizers.
  intl::bind(rt, [](jsi::Runtime &rt, [[maybe_unused]] const std::string &named) -> intl::Found {
#if defined(__ANDROID__)
    static intl::Libraries libraries;
    return libraries.find(rt, named, [](const std::string &file) -> intl::Library {
      void *lib = dlopen(file.c_str(), RTLD_NOW | RTLD_LOCAL);
      if (!lib) return intl::notOpened(file, dlerror());
      auto install = reinterpret_cast<intl::Install>(dlsym(lib, "bake_app_install_intl"));
      if (!install) return {nullptr, nullptr, file + " is missing symbol bake_app_install_intl"};
      return {install, static_cast<const char *>(dlsym(lib, "bake_app_intl_jsi"))};
    });
#else
    // A library that is there and does not load is an error. One that is not there leaves its APIs undefined.
    std::string load_error;
#if defined(__APPLE__)
    intl::Install install = bake_app_install_intl;
#if TARGET_OS_OSX
    if (!install) {
      static intl::Install cached_install = nullptr;
      if (!cached_install) {
        auto try_load = [&](const char *path, bool required) -> intl::Install {
          const bool record_error = required || access(path, F_OK) == 0;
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
#endif
#elif defined(_WIN32)
    static intl::Install cached_install = nullptr;
    if (!cached_install) {
      auto try_load = [&](const std::wstring &path, bool required) -> intl::Install {
        HMODULE lib = LoadLibraryW(path.c_str());
        const DWORD code = lib ? 0 : GetLastError();
        auto fn = lib ? reinterpret_cast<intl::Install>(GetProcAddress(lib, "bake_app_install_intl")) : nullptr;
        if (lib && !fn) load_error = "the Intl library is missing symbol bake_app_install_intl";
        else if (!lib && (required || GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES))
          load_error = "failed to load the Intl library: Windows error " + std::to_string(code);
        return fn;
      };
      wchar_t env_buf[32768];
      DWORD env_len = GetEnvironmentVariableW(L"BAKE_APP_INTL_LIB", env_buf, 32768);
      if (env_len > 0 && env_len < 32768) {
        cached_install = try_load(std::wstring(env_buf, env_len), true);
      } else {
        wchar_t exe_buf[32768];
        DWORD exe_len = GetModuleFileNameW(nullptr, exe_buf, 32768);
        if (exe_len > 0 && exe_len < 32768) {
          std::wstring exe(exe_buf, exe_len);
          auto slash = exe.find_last_of(L"\\/");
          if (slash != std::wstring::npos) {
            cached_install = try_load(exe.substr(0, slash + 1) + L"bakeapp-intl.dll", false);
          }
        }
        if (!cached_install) {
          cached_install = try_load(L"bakeapp-intl.dll", false);
        }
      }
    }
    intl::Install install = cached_install;
#endif
    if (!install && !load_error.empty())
      throw jsi::JSError(rt, "Rebuild the native host with the bundle's Intl extensions (" + load_error + ")");
    return {install};
#endif
  });
#else
  (void)rt;
#endif
}

void installMeasureText(jsi::Runtime &rt, JsiDocHandle doc) {
  jsi::Object global = rt.global();
  // RC-8: Synchronous CSS font text measurement for @bake-native/core (`measureText` / Pretext)
  global.setProperty(
      rt,
      "__bakeMeasureText",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "__bakeMeasureText"),
          2,
          [doc](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
            std::string font_str = (count >= 1 && args[0].isString()) ? args[0].getString(rt).utf8(rt) : "";
            std::string text = (count >= 2 && args[1].isString()) ? args[1].getString(rt).utf8(rt) : "";
            jsi_core::ParsedCssFont parsed;
            if (!jsi_core::parseCssFontShorthand(font_str, &parsed)) {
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
            bake_jsi_core_measure_font_text(doc.ctx,
                utf8Bytes(parsed.families),
                parsed.families.size(),
                parsed.italic ? 1 : 0,
                utf8Bytes(text),
                text.size(),
                parsed.size_px,
                parsed.weight,
                &out_w);
            return jsi::Value(static_cast<double>(out_w));
          }));
}

void installWebGlobals(jsi::Runtime &rt, WebGlobalsContext ctx) {
  jsi::Object global = rt.global();

  // performance.now() and performance.timeOrigin
  const double epoch_now_ms =
      std::chrono::duration<double, std::milli>(std::chrono::system_clock::now().time_since_epoch()).count();
  const auto steady_origin = std::chrono::steady_clock::now();
  const double initial_now_ms = ctx.now_ms ? ctx.now_ms(ctx.env_ctx) : 0.0;
  const double time_origin_ms = epoch_now_ms - initial_now_ms;
  jsi::Object perf(rt);
  perf.setProperty(rt, "timeOrigin", jsi::Value(time_origin_ms));
  perf.setProperty(
      rt,
      "now",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "now"),
          0,
          [env_ctx = ctx.env_ctx, now_ms = ctx.now_ms, steady_origin](
              jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
            if (now_ms) {
              return jsi::Value(now_ms(env_ctx));
            }
            double t =
                std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - steady_origin).count();
            return jsi::Value(t);
          }));
  global.setProperty(rt, "performance", std::move(perf));

  // globalThis.structuredClone(value, options?)
  global.setProperty(
      rt,
      "structuredClone",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "structuredClone"),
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
  jsi::Object objectCtor = global.getPropertyAsObject(rt, "Object");
  jsi::Object symCtor = global.getPropertyAsObject(rt, "Symbol");
  jsi::Value toStringTagSym = symCtor.getProperty(rt, "toStringTag");
  std::shared_ptr<jsi::Function> typedArrayTagGetter;
  std::shared_ptr<jsi::Function> typedArrayByteLengthGetter;
  std::shared_ptr<jsi::Function> typedArrayByteOffsetGetter;
  std::shared_ptr<jsi::Function> typedArrayBufferGetter;
  std::shared_ptr<jsi::Function> abIsViewFn;
  {
    jsi::Value abCtorVal = global.getProperty(rt, "ArrayBuffer");
    if (abCtorVal.isObject()) {
      jsi::Value isViewVal = abCtorVal.getObject(rt).getProperty(rt, "isView");
      if (isViewVal.isObject() && isViewVal.getObject(rt).isFunction(rt)) {
        abIsViewFn = std::make_shared<jsi::Function>(isViewVal.getObject(rt).getFunction(rt));
      }
    }
    jsi::Value u8Ctor = global.getProperty(rt, "Uint8Array");
    if (u8Ctor.isObject()) {
      jsi::Value u8Proto = u8Ctor.getObject(rt).getProperty(rt, "prototype");
      if (u8Proto.isObject()) {
        jsi::Value taProto = objectCtor.getPropertyAsFunction(rt, "getPrototypeOf").call(rt, u8Proto);
        if (taProto.isObject()) {
          jsi::Function gopd = objectCtor.getPropertyAsFunction(rt, "getOwnPropertyDescriptor");
          auto captureGetter = [&](const jsi::Value &key) -> std::shared_ptr<jsi::Function> {
            jsi::Value desc = gopd.callWithThis(rt, objectCtor, taProto, key);
            if (desc.isObject()) {
              jsi::Value getter = desc.getObject(rt).getProperty(rt, "get");
              if (getter.isObject() && getter.getObject(rt).isFunction(rt)) {
                return std::make_shared<jsi::Function>(getter.getObject(rt).getFunction(rt));
              }
            }
            return nullptr;
          };
          if (toStringTagSym.isSymbol()) {
            typedArrayTagGetter = captureGetter(toStringTagSym);
          }
          typedArrayByteLengthGetter = captureGetter(jsi::String::createFromAscii(rt, "byteLength"));
          typedArrayByteOffsetGetter = captureGetter(jsi::String::createFromAscii(rt, "byteOffset"));
          typedArrayBufferGetter = captureGetter(jsi::String::createFromAscii(rt, "buffer"));
        }
      }
    }
  }

  // crypto.getRandomValues + crypto.randomUUID (W3C Web Crypto over OS CSPRNG)
  // Methods live on a prototype with Symbol.toStringTag = 'Crypto' (matching Chromium and
  // allowing bake-prelude.js traps to shadow them as own properties during baking).
  jsi::Object cryptoProto(rt);
  cryptoProto.setProperty(
      rt,
      "getRandomValues",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "getRandomValues"),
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
            if (!jsi_core::isIntegerTypedArrayTag(tag)) {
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
      rt,
      "randomUUID",
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, "randomUUID"),
          0,
          [](jsi::Runtime &rt, const jsi::Value &thisVal, const jsi::Value *, size_t) -> jsi::Value {
            if (!thisVal.isObject() || !thisVal.getObject(rt).hasNativeState<CryptoBrandState>(rt)) {
              throw makeTypeError(rt, "Illegal invocation");
            }
            uint8_t b[16];
            if (!fillRandomBytes(b, 16)) {
              throw jsi::JSError(rt, "Failed to execute 'randomUUID' on 'Crypto': CSPRNG failure.");
            }
            return jsi::String::createFromUtf8(rt, jsi_core::formatUuidV4(b));
          }));
  if (toStringTagSym.isSymbol()) {
    jsi::Object tagDesc(rt);
    tagDesc.setProperty(rt, "value", jsi::String::createFromAscii(rt, "Crypto"));
    tagDesc.setProperty(rt, "configurable", true);
    objectCtor.getPropertyAsFunction(rt, "defineProperty")
        .call(rt, cryptoProto, toStringTagSym, tagDesc);
  }
  jsi::Object cryptoObj(rt);
  cryptoObj.setNativeState(rt, std::make_shared<CryptoBrandState>());
  objectCtor.getPropertyAsFunction(rt, "setPrototypeOf").call(rt, cryptoObj, cryptoProto);
  global.setProperty(rt, "crypto", std::move(cryptoObj));

  // console.{log, debug, info, warn, error}
  jsi::Object consoleObj(rt);
  auto makeLogFn = [&rt, env_ctx = ctx.env_ctx, console_log = ctx.console_log](const char *name, int level) {
    return jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, name),
        1,
        [env_ctx, console_log, level](
            jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
          if (console_log) {
            std::string msg;
            for (size_t i = 0; i < count; ++i) {
              if (i > 0) msg.push_back(' ');
              msg += consoleArgText(rt, args[i], valueToLogString);
            }
            console_log(env_ctx, level, msg.c_str());
          }
          return jsi::Value::undefined();
        });
  };
  consoleObj.setProperty(rt, "log", makeLogFn("log", 0));
  consoleObj.setProperty(rt, "debug", makeLogFn("debug", 0));
  consoleObj.setProperty(rt, "info", makeLogFn("info", 0));
  consoleObj.setProperty(rt, "warn", makeLogFn("warn", 1));
  consoleObj.setProperty(rt, "error", makeLogFn("error", 2));
  global.setProperty(rt, "console", std::move(consoleObj));
  installConsoleFormat(rt);
}

} // namespace bake::detail
