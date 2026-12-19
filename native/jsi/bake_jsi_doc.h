#ifndef BAKE_JSI_DOC_H
#define BAKE_JSI_DOC_H

#include "bake_jsi_c.h"

#ifdef __cplusplus
extern "C" {
#endif

// Mirrors bake-jsi/src/doc_ops.rs. String arguments are borrowed UTF-8 byte spans.
enum { JSI_TEXT, JSI_IMAGE, JSI_CLASS, JSI_CUSTOM_PAYLOAD };
enum { JSI_RECT, JSI_SCROLL_SIZE };
enum { JSI_FOCUS, JSI_BLUR };
enum { JSI_POPOVER, JSI_MODAL, JSI_HIDE };

typedef struct JsiDocOps {
  void (*init_viewport)(void *, float, float);
  uint8_t (*is_live)(void *, bake_node *);
  bake_node *(*root)(void *);
  float (*font_scale)(void *);
  bake_node *(*create)(void *, uint8_t);
  bake_node *(*create_custom)(void *, uint32_t);
  uint32_t (*register_custom)(void *, const uint8_t *, size_t);
  int32_t (*stylesheet)(void *, const uint8_t *, size_t, const uint8_t *, size_t);
  uint8_t (*commit_current)(void *, bake_commit_stats *);
  void (*measure_font_text)(void *, const uint8_t *, size_t, uint8_t, const uint8_t *, size_t, float, uint16_t, float *);
  void (*set_style)(void *, bake_node *, uint16_t, double, uint8_t);
  uint8_t (*try_translate)(void *, bake_node *, double, double);
  uint8_t (*transform_direct)(void *, bake_node *, const bake_transform2d *);
  void (*opacity_direct)(void *, bake_node *, float);
  void (*set_string)(void *, bake_node *, uint8_t, const uint8_t *, size_t);
  uint8_t (*set_custom_floats)(void *, bake_node *, const float *, size_t);
  void (*set_attr)(void *, bake_node *, const uint8_t *, size_t, const uint8_t *, size_t, uint8_t);
  void (*set_handlers)(void *, bake_node *, uint32_t);
  void (*insert)(void *, bake_node *, bake_node *, bake_node *);
  void (*remove)(void *, bake_node *, bake_node *);
  void (*clear)(void *, bake_node *);
  void (*geometry)(void *, bake_node *, uint8_t, float *);
  size_t (*computed_style)(void *, bake_node *, const uint8_t *, size_t, uint8_t *, size_t);
  void (*focus)(void *, bake_node *, uint8_t, uint8_t);
  void (*scroll_to)(void *, bake_node *, float, float, uint8_t);
  void (*overlay)(void *, bake_node *, uint8_t, uint8_t, bake_node *);
} JsiDocOps;

typedef struct JsiDocHandle {
  void *ctx;
  const JsiDocOps *ops;
} JsiDocHandle;

// The document and callback context must outlive the runtime.
bake_jsi_runtime *bake_jsi_runtime_new_with_ops(JsiDocHandle doc, const bake_jsi_env_c *env,
                                                float viewport_w, float viewport_h, float dpr);

#ifdef __cplusplus
}
#endif
#endif
