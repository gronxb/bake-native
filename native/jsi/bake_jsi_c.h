#ifndef BAKE_JSI_C_H
#define BAKE_JSI_C_H

#include <stddef.h>
#include <stdint.h>

#include "bake_core.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct bake_jsi_runtime bake_jsi_runtime;

typedef enum bake_jsi_value_kind {
  BAKE_JSI_UNDEFINED = 0,
  BAKE_JSI_NULL = 1,
  BAKE_JSI_BOOL = 2,
  BAKE_JSI_NUMBER = 3,
  BAKE_JSI_STRING = 4,
  BAKE_JSI_ARRAY = 5,
  BAKE_JSI_OBJECT = 6,
  BAKE_JSI_BYTES = 7,
} bake_jsi_value_kind;

typedef struct bake_jsi_value bake_jsi_value;

bake_jsi_value_kind bake_jsi_value_get_kind(const bake_jsi_value *v);
uint8_t bake_jsi_value_get_bool(const bake_jsi_value *v);
double bake_jsi_value_get_number(const bake_jsi_value *v);
const char *bake_jsi_value_get_string(const bake_jsi_value *v, size_t *out_len);
const uint8_t *bake_jsi_value_get_bytes(const bake_jsi_value *v, size_t *out_len);
size_t bake_jsi_value_count(const bake_jsi_value *v);
const bake_jsi_value *bake_jsi_value_item(const bake_jsi_value *v, size_t index);
const char *bake_jsi_value_key(const bake_jsi_value *v, size_t index, size_t *out_len);

bake_jsi_value *bake_jsi_value_new_undefined(void);
bake_jsi_value *bake_jsi_value_new_null(void);
bake_jsi_value *bake_jsi_value_new_bool(uint8_t b);
bake_jsi_value *bake_jsi_value_new_number(double n);
bake_jsi_value *bake_jsi_value_new_string(const char *utf8, size_t len);
bake_jsi_value *bake_jsi_value_new_bytes(const uint8_t *bytes, size_t len);
bake_jsi_value *bake_jsi_value_new_array(size_t reserve);
bake_jsi_value *bake_jsi_value_new_object(size_t reserve);
void bake_jsi_value_array_push(bake_jsi_value *arr, bake_jsi_value *item);
void bake_jsi_value_object_set(bake_jsi_value *obj, const char *key, size_t key_len, bake_jsi_value *val);
void bake_jsi_value_free(bake_jsi_value *v);

typedef struct bake_jsi_finalizer_stats {
  uint64_t main_thread_hash;
  uint32_t total_finalized;
  uint32_t same_thread_finalized;
  uint32_t other_thread_finalized;
  uint64_t last_finalizer_thread_hash;
} bake_jsi_finalizer_stats;

typedef struct bake_jsi_env_c {
  void *ctx;
  void (*schedule_timeout)(void *ctx, uint32_t id, double delay_ms, uint8_t repeat);
  void (*cancel_timeout)(void *ctx, uint32_t id);
  void (*request_raf)(void *ctx, uint32_t id);
  void (*cancel_raf)(void *ctx, uint32_t id);
  double (*now_ms)(void *ctx);
  void (*console_log)(void *ctx, int level, const char *msg);
  void (*on_commit)(void *ctx, bake_commit_stats stats);
  void (*fetch_start)(void *ctx, uint32_t req_id, const char *url, const char *method,
                      const bake_jsi_value *headers, const char *body);
  void (*fetch_cancel)(void *ctx, uint32_t req_id);
  // Returns 1 if sync result written to *out_result (caller frees via bake_jsi_value_free; NULL = undefined),
  // 2 if async promise (settled later via bake_jsi_settle_promise), -1 if error written to err_buf.
  int (*invoke_module)(void *ctx, uint32_t req_id, const char *module_name, const char *method_name,
                       const bake_jsi_value *args, bake_jsi_value **out_result,
                       char *err_buf, size_t err_cap);
  int (*invoke_view_command)(void *ctx, uint32_t req_id, double node_key, const char *view_name,
                             const char *cmd_name, const bake_jsi_value *args,
                             bake_jsi_value **out_result, char *err_buf, size_t err_cap);
  void (*set_screen_group)(void *ctx, const char *group);
  // Save the language the app chose (`setLocale`), or forget it when `tag` is empty.
  void (*save_locale)(void *ctx, const char *tag);
  const char *platform_os;
  // Synchronously load a lazy chunk (.hbc or .js) by relative chunk_id (e.g. "chunks/foo.hbc").
  // Host sets *out_ptr and *out_len (and optional *out_release + *out_release_ctx to release
  // the buffer when Hermes no longer references it; when *out_release is NULL the bytes are copied)
  // and returns 1 on success, or writes err_buf and returns -1 on error.
  int (*load_chunk)(void *ctx, const char *chunk_id,
                    const uint8_t **out_ptr, size_t *out_len,
                    void (**out_release)(void *release_ctx, const uint8_t *ptr, size_t len),
                    void **out_release_ctx,
                    char *err_buf, size_t err_cap);
  // Called from a background Worker thread (coalesced) to ask the host to schedule
  // `bake_jsi_drain_worker_events(rt)` on the main (UI) thread.
  // If `wake_ctx` is non-null, `wake_main` receives `wake_ctx`; otherwise it receives `ctx`.
  void (*wake_main)(void *ctx);
  void *wake_ctx;
  // On-demand query for the BakeNative root viewport's top-left origin in OS window CSS px / dp
  // (the coordinate space `<Modal>` uses). Called on demand by `measureInWindow`,
  // `getBoundingClientRect` (`__bn.rect`), and at most once per layout flush when a raw layout
  // listener's box changed (0 calls when unchanged).
  void (*root_window_origin)(void *ctx, float *out_x, float *out_y);
} bake_jsi_env_c;

bake_jsi_runtime *bake_jsi_runtime_new(bake_doc *doc, const bake_jsi_env_c *env,
                                   float viewport_w, float viewport_h, float dpr);
// Ends the runtime. From inside a call into it (a native module that closes its page) the free waits until the
// outermost call has returned. Until then the code that runs goes on to its end and can still call native modules;
// nothing enters the runtime any more, and timers, frames, requests and sockets do not start. The document and the
// callback contexts must live until `freed` is called, once, right after the free. `freed` may be NULL.
void bake_jsi_runtime_free_then(bake_jsi_runtime *rt, void (*freed)(void *ctx), void *ctx);
void bake_jsi_runtime_free(bake_jsi_runtime *rt);
// Only closes, for a host that itself knows when no call runs any more, and frees then.
void bake_jsi_runtime_close(bake_jsi_runtime *rt);
void bake_jsi_update_viewport(bake_jsi_runtime *rt, float w, float h, float dpr);
void bake_jsi_set_font_scale(bake_jsi_runtime *rt, float font_scale);
// The app's language from `bake_resolve_screen`, before the bundle runs. `host_property`: the name of
// the property the embedding app gave the language with, or NULL; `can_save`: the host has a key to
// save the app's own choice under (`bake_saved_locale_key`).
void bake_jsi_set_locale(bake_jsi_runtime *rt, const bake_app_locale *locale,
                         const char *host_property, uint8_t can_save);
void bake_jsi_set_screen(bake_jsi_runtime *rt, const char *screen);
void bake_jsi_set_screen_group(bake_jsi_runtime *rt, const char *group);
void bake_jsi_set_screen_params(bake_jsi_runtime *rt, const bake_jsi_value *params);
void bake_jsi_set_global(bake_jsi_runtime *rt, const char *name, const bake_jsi_value *value);

// Returns 0 on success, non-zero on JS exception (copied into err_buf if provided). `rt` can be gone when any of the
// calls from here on return: the code they ran can have closed the page.
int  bake_jsi_eval_bundle(bake_jsi_runtime *rt, const uint8_t *bytes, size_t len,
                        const char *source_url, char *err_buf, size_t err_cap);
int  bake_jsi_dispatch_event(bake_jsi_runtime *rt, bake_node *node, const char *type,
                           double payload, const bake_jsi_value *extra);
// Both UTF-8 spans are borrowed for this call. Mirrors RawKeyEvent in bake-jsi/src/keyboard.rs.
typedef struct bake_jsi_key_event {
  const uint8_t *key;
  size_t key_len;
  const uint8_t *code;
  size_t code_len;
  uint32_t key_code;
  uint8_t down, shift, ctrl, alt, meta, is_composing, repeat;
} bake_jsi_key_event;
int bake_jsi_dispatch_key_event(bake_jsi_runtime *rt, bake_node *node, const bake_jsi_key_event *event);
void bake_jsi_dispatch_host_event(bake_jsi_runtime *rt, const char *name, const bake_jsi_value *payload);
int  bake_jsi_dispatch_stream_chunk(bake_jsi_runtime *rt, uint32_t stream_id, const uint8_t *bytes, size_t len);
void bake_jsi_fire_timer(bake_jsi_runtime *rt, uint32_t id);
void bake_jsi_fire_raf(bake_jsi_runtime *rt, uint32_t id, double timestamp_ms);
void bake_jsi_settle_fetch(bake_jsi_runtime *rt, uint32_t req_id, int status,
                         const bake_jsi_value *headers, const char *body_utf8, const char *error_utf8);
void bake_jsi_settle_promise(bake_jsi_runtime *rt, uint32_t req_id, uint8_t ok,
                             const bake_jsi_value *value, const char *error_utf8);
// Drain all queued Dedicated Worker -> main thread events (messages, errors, console logs).
// Returns the number of events processed.
size_t bake_jsi_drain_worker_events(bake_jsi_runtime *rt);
// The global `name` when it holds a number, which is then cleared (set to undefined); `fallback`
// otherwise. A host reads what a script it evaluated left for it (HMR: __bakeHmrLastLevel).
double bake_jsi_take_global_number(bake_jsi_runtime *rt, const char *name, double fallback);
void bake_jsi_collect_garbage(bake_jsi_runtime *rt);
// Memory is short: collects garbage when a node was removed since the last time. `screen`: 0 nobody sees the root,
// 1 visible, 2 a finger is down or a scroll moves. Returns 0 when the user would see the pause: ask again in the next
// frame. Call it outside every other call into the document. Hermes gives the nodes back on its own thread, after the
// return, and `wake_main` then asks for the main thread: drain the document's release queue there.
uint8_t bake_jsi_trim_memory(bake_jsi_runtime *rt, uint8_t screen);
void bake_jsi_get_finalizer_stats(const bake_jsi_runtime *rt, bake_jsi_finalizer_stats *out);
uint32_t bake_jsi_bytecode_version(void);

#ifdef __cplusplus
}
#endif

#endif /* BAKE_JSI_C_H */
