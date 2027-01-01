#ifndef BAKE_JSI_DOC_H
#define BAKE_JSI_DOC_H

#include "bake_jsi_c.h"

#ifdef __cplusplus
extern "C" {
#endif

// Mirrors bake-jsi/src/doc_ops.rs. String arguments are borrowed UTF-8 byte spans.
enum { JSI_TEXT, JSI_IMAGE, JSI_CLASS, JSI_CUSTOM_PAYLOAD };
enum { JSI_RECT, JSI_LAYOUT_FRAME, JSI_IS_IN_MODAL };
enum { JSI_FOCUS, JSI_BLUR, JSI_FOCUS_REPORT };
enum { JSI_MODAL = 1, JSI_HIDE };

typedef struct JsiDocOps {
  uint8_t (*commit_current)(void *, bake_commit_stats *, bake_node **);
  uint8_t (*try_translate)(void *, bake_node *, double, double);
  uint8_t (*transform_direct)(void *, bake_node *, const bake_transform2d *);
  void (*opacity_direct)(void *, bake_node *, float);
  void (*set_string)(void *, bake_node *, uint8_t, const uint8_t *, size_t);
  void (*focus)(void *, bake_node *, uint8_t, uint8_t);
  // Returns 1 when the scroll waits for the next commit.
  uint8_t (*scroll_to)(void *, bake_node *, float, float, uint8_t);
  void (*publish_background)(void *, bake_node *);
  void (*publish_custom_floats)(void *, bake_node *);
  void (*reparent)(void *, bake_node *, bake_node *, bake_node *);
  void (*remove_child)(void *, bake_node *, bake_node *);
  void (*clear_children)(void *, bake_node *);
  void (*hide_overlay)(void *, bake_node *);
  void (*bind_keyboard)(void *, bake_node *, uint8_t, float, float);
} JsiDocOps;

typedef struct JsiDocHandle {
  void *ctx;
  const JsiDocOps *ops;
} JsiDocHandle;

#ifdef BAKE_JSI_CHECKS
// Ends the process when JavaScript is entered while a commit holds this document.
void bake_jsi_core_check_entry(void *);
#endif
void bake_jsi_core_note_key_down(void *, uint8_t shortcut);
// An offset of the host, x and y, becomes `scrollLeft` and `scrollTop`.
void bake_jsi_core_scroll_from_start(void *, bake_node *, double offset[2]);
// `bake_jsi_core_scroll_from_start` leaves each number of the page, or of the boxes, whose field is false. Read it before
// the call.
typedef struct JsiStartsAtAnEnd {
  bool page;
  bool a_box;
} JsiStartsAtAnEnd;
const JsiStartsAtAnEnd *bake_jsi_core_starts_at_an_end(void *);
void bake_jsi_core_observe_keyboard(void *, uint8_t, uint8_t);
uint8_t bake_jsi_core_read_keyboard(void *, double out[7]);
void bake_jsi_core_init_viewport(void *, float, float);
uint8_t bake_jsi_core_begin_trim(void *, uint8_t screen, void (*wake)(void *), void *wake_ctx);
void bake_jsi_core_end_trim(void *);
uint8_t bake_jsi_core_is_live(void *, bake_node *);
bake_node *bake_jsi_core_root(void *);
float bake_jsi_core_font_scale(void *);
bake_node *bake_jsi_core_create(void *, uint8_t);
bake_node *bake_jsi_core_create_custom(void *, uint32_t);
uint32_t bake_jsi_core_register_custom(void *, const uint8_t *, size_t);
int32_t bake_jsi_core_stylesheet(void *, const uint8_t *, size_t, const uint8_t *, size_t);
void bake_jsi_core_measure_font_text(void *, const uint8_t *, size_t, uint8_t, const uint8_t *, size_t, float, uint16_t, float *);
// Pass a retained node handle. A nonzero result requires publish_background before returning to JS.
uint8_t bake_jsi_core_set_style(void *, bake_node *, uint16_t, double, uint8_t);
uint8_t bake_jsi_core_set_custom_floats(JsiDocHandle, bake_node *, const float *, size_t);
void bake_jsi_core_set_attr(void *, bake_node *, const uint8_t *, size_t, const uint8_t *, size_t, uint8_t);
size_t bake_jsi_core_lint_inline_style(void *, const uint8_t *, size_t, uint8_t *, size_t);
void bake_jsi_core_set_handlers(void *, bake_node *, uint32_t);
// 0, or why nothing changed.
uint8_t bake_jsi_core_insert(JsiDocHandle, bake_node *, bake_node *, bake_node *);
void bake_jsi_core_remove(JsiDocHandle, bake_node *, bake_node *);
void bake_jsi_core_clear(JsiDocHandle, bake_node *);
void bake_jsi_core_geometry(void *, bake_node *, uint8_t, float *);
// scrollWidth, scrollHeight, scrollLeft, scrollTop, and scrollLeft and scrollTop at the far end.
void bake_jsi_core_scroll_state(void *, bake_node *, float out[6]);
// The first 16 numbers of readElementGeometry in packages/core/src/signal/geometry.js. Gives back offsetParent, or null.
bake_node *bake_jsi_core_element_geometry(void *, bake_node *, float root_x, float root_y, float out[16]);
uint32_t bake_jsi_core_layout_changes(void *);
void bake_jsi_core_measure_in_window(void *, bake_node *, float, float, float *);
size_t bake_jsi_core_computed_style(void *, bake_node *, const uint8_t *, size_t, uint8_t *, size_t);
// matchMedia. The text is written as for computed_style. A report is due once, after a commit, while JS listens.
size_t bake_jsi_core_media_text(const uint8_t *, size_t, uint8_t *, size_t);
uint8_t bake_jsi_core_media_matches(void *, const uint8_t *, size_t);
void bake_jsi_core_watch_media(void *, uint8_t);
uint8_t bake_jsi_core_take_media_report(void *);
void bake_jsi_core_overlay(JsiDocHandle, bake_node *, uint8_t, bake_node *);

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

// The document and callback context must outlive the runtime.
bake_jsi_runtime *bake_jsi_runtime_new_with_ops(JsiDocHandle doc, const bake_jsi_env_c *env,
                                                float viewport_w, float viewport_h, float dpr);

#ifdef __cplusplus
}
#endif
#endif
