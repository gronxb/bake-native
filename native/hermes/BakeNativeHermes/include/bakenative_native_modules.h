// Consumer C ABI for registering native JS functions in an BakeNative host.
// The engine is borrowed. Install functions on the engine's JS thread before evaluating the bundle.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/// Exported from bakenative_hermes.dll on Windows (tools/build-hermes/windows.ps1); empty elsewhere.
#if defined(_WIN32) && defined(BAKE_HERMES_BUILDING_DLL)
#define BAKE_HERMES_API __declspec(dllexport)
#else
#define BAKE_HERMES_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

/// One Hermes runtime. Use it only on its JS thread.
typedef struct bake_engine bake_engine;

/// Core thread, once per Hermes runtime a root creates, after the core's own globals and before
/// the bundle evaluates: `host_ctx` is the root's `bake_host.ctx`, `engine` its `bake_engine*`
/// (bakenative_hermes.h). The host installs `native.<Module>.*` there.
typedef void (*bake_engine_hook_fn)(void *host_ctx, void *engine);

/// Process-wide (any thread); affects runtimes created afterwards. NULL clears it.
void bake_set_engine_hook(bake_engine_hook_fn hook);

// Native functions (JSI host functions under `globalThis.__bnModules`). Values cross as an
// `bake_value` tree (no JSON). Define them before loading the bundle.

typedef enum bake_value_kind {
  BAKE_VALUE_UNDEFINED = 0,
  BAKE_VALUE_NULL = 1,
  BAKE_VALUE_BOOL = 2,
  BAKE_VALUE_NUMBER = 3,
  BAKE_VALUE_STRING = 4,
  BAKE_VALUE_ARRAY = 5,
  BAKE_VALUE_OBJECT = 6,
  BAKE_VALUE_ARRAY_BUFFER = 7, // inbound bytes, read using bake_value_get_string (borrowed, see below)
} bake_value_kind;

typedef struct bake_value bake_value;

BAKE_HERMES_API bake_value_kind bake_value_get_kind(const bake_value *v);
BAKE_HERMES_API bool bake_value_get_bool(const bake_value *v);
BAKE_HERMES_API double bake_value_get_number(const bake_value *v);
/// String UTF-8 or ArrayBuffer bytes. Use length; a string is valid while `v` lives. An
/// ArrayBuffer argument is borrowed from the JS heap, not copied: its bytes are valid only until
/// the native function that received it returns (the JS thread is blocked in it), and are
/// neither NUL-terminated nor writable. Copy what must outlive the call.
BAKE_HERMES_API const char *bake_value_get_string(const bake_value *v, size_t *length);
/// Array items / object entries.
BAKE_HERMES_API size_t bake_value_count(const bake_value *v);
BAKE_HERMES_API const bake_value *bake_value_item(const bake_value *v, size_t index);
BAKE_HERMES_API const char *bake_value_key(const bake_value *v, size_t index, size_t *length);

BAKE_HERMES_API bake_value *bake_value_new(bake_value_kind kind);
BAKE_HERMES_API bake_value *bake_value_new_bool(bool b);
BAKE_HERMES_API bake_value *bake_value_new_number(double n);
BAKE_HERMES_API bake_value *bake_value_new_string(const char *utf8, size_t length);
/// Moves `item` into an array (key ignored) or object, and frees the `item` handle.
BAKE_HERMES_API void bake_value_append(bake_value *container, const char *key, size_t key_length, bake_value *item);
BAKE_HERMES_API void bake_value_free(bake_value *v);

/// Sync native function: `args` is an array (borrowed). Return an owned value (NULL = undefined).
/// To throw, set `*error` to an owned value (string, or object with `message`, `code`, ...).
typedef bake_value *(*bake_native_function)(void *context, const bake_value *args, bake_value **error);
/// Async native function: JS gets a Promise; settle `promise` with bake_engine_settle.
typedef void (*bake_native_async_function)(void *context, const bake_value *args, uint64_t promise);
/// Called once when the runtime drops the function (engine destroyed).
typedef void (*bake_release_context)(void *context);

/// `globalThis.__bnModules.<path>` = function (path like "Haptics.impact"; parents are created).
BAKE_HERMES_API bool bake_engine_define_function(bake_engine *engine, const char *path, bake_native_function fn, void *context,
                                bake_release_context release);
BAKE_HERMES_API bool bake_engine_define_async_function(bake_engine *engine, const char *path, bake_native_async_function fn,
                                      void *context, bake_release_context release);
/// `globalThis.__bnModules.<path>` = value (borrowed).
BAKE_HERMES_API bool bake_engine_define_value(bake_engine *engine, const char *path, const bake_value *value);
/// Resolves (ok) / rejects (value = error, as for `*error`) a promise and drains microtasks.
/// Call on the engine's thread. Consumes `value` (may be NULL). False if `promise` is unknown.
BAKE_HERMES_API bool bake_engine_settle(bake_engine *engine, uint64_t promise, bool ok, bake_value *value);

#ifdef __cplusplus
}
#endif
