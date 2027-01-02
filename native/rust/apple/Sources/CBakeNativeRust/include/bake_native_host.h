#ifndef BAKE_NATIVE_HOST_H
#define BAKE_NATIVE_HOST_H

#include "bake_core.h"
#include "paint.h"
#include "bake_jsi_c.h"
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Mirrors bake-host. Payload pointers and their nested slices are borrowed only
 * during the callback. Strings are UTF-8, with byte lengths and no terminator. */
typedef uint8_t BakeHostNodeKind;
#define BAKE_HOST_VIEW 0u
#define BAKE_HOST_TEXT 1u
#define BAKE_HOST_IMAGE 2u
#define BAKE_HOST_SCROLL_VIEW 3u
#define BAKE_HOST_LIST 4u
#define BAKE_HOST_TEXT_INPUT 5u
#define BAKE_HOST_SWITCH 6u
#define BAKE_HOST_SLIDER 7u
#define BAKE_HOST_ACTIVITY_INDICATOR 8u
#define BAKE_HOST_MODAL 9u
#define BAKE_HOST_SVG 10u
#define BAKE_HOST_WEB_VIEW 11u
#define BAKE_HOST_CUSTOM 12u
#define BAKE_HOST_ROOT 13u

typedef bake_transform2d BakeTransform2D;
typedef bake_shadow_spec BakeShadowSpec;
typedef bake_gradient_spec BakeGradientSpec;
typedef bake_sticky_constraint BakeStickyConstraint;

typedef struct BakeStickyOffset {
  float x, y;
} BakeStickyOffset;

BakeStickyOffset bake_native_sticky_offset(BakeStickyConstraint constraint, float scroll_x,
                                           float scroll_y, float width, float height);

typedef struct BakeDecorationLines {
  int32_t underline_top, line_through_top, thickness;
} BakeDecorationLines;

/* Where the lines of `text-decoration` go for one line of text, in whole device px, y down. `baseline`, `font_size`
 * and `ascent` are device px, `ascent` the one that placed the baseline. `underline_offset` is CSS px, NAN for auto. */
BakeDecorationLines bake_native_decoration_lines(float baseline, float font_size, float ascent, float underline_offset,
                                     float scale);

typedef struct BakeHostSize {
  float width, height;
} BakeHostSize;

typedef struct BakeResolvedVisual {
  uint32_t bg_argb;
  float radius[4];
  uint8_t border_curve;
  float border_width, border_widths[4];
  uint32_t border_argb, border_colors[4];
  uint8_t border_style;
  float opacity;
  BakeShadowSpec shadow;
  BakeGradientSpec gradient;
  bool overflow_clip;
  int32_t z_index;
  float filter_blur, backdrop_blur;
  uint8_t background_clip;
} BakeResolvedVisual;

typedef struct BakeResolvedTextRun {
  const uint8_t *text_ptr;
  size_t text_len;
  const uint8_t *font_family_ptr;
  size_t font_family_len;
  uint32_t argb;
  float font_size;
  uint16_t weight;
  uint8_t italic, text_decoration;
  float letter_spacing, line_height;
  // CSS font-synthesis: bit 0 allows a synthetic bold, bit 1 a synthetic slant.
  uint8_t synthesis;
  // Its letters join those of the run before, in one font: the core measured both as one text.
  bool joins_previous;
} BakeResolvedTextRun;

typedef struct BakeResolvedTextRuns {
  const BakeResolvedTextRun *runs_ptr;
  size_t runs_len;
  // text_overflow: 0 no sign, 1 "…", 2 "..."; +4: one line, cut at a letter (CUT_AT_LETTER in bake-host).
  uint8_t max_lines, text_align, text_overflow, direction, text_transform;
  // Always 0 here: only a host that breaks the lines itself hears when its box is made for unbroken lines.
  uint8_t unbroken;
  float insets[4];
} BakeResolvedTextRuns;

typedef struct BakeResolvedImage {
  const uint8_t *src_ptr;
  size_t src_len;
  uint8_t object_fit;
  float pos_x_pct, pos_x_px, pos_y_pct, pos_y_px;
  float insets[4];
} BakeResolvedImage;

typedef uint8_t BakeControlKind;
#define BAKE_HOST_CONTROL_NONE 0u
#define BAKE_HOST_CONTROL_TEXT_INPUT 1u
#define BAKE_HOST_CONTROL_SWITCH 2u
#define BAKE_HOST_CONTROL_SLIDER 3u
#define BAKE_HOST_CONTROL_ACTIVITY_INDICATOR 4u
#define BAKE_HOST_CONTROL_MODAL 5u

typedef struct BakeControlPatch {
  BakeControlKind kind;
  const uint8_t *value_ptr;
  size_t value_len;
  const uint8_t *placeholder_ptr;
  size_t placeholder_len;
  uint32_t placeholder_argb;
  uint8_t checked, disabled, read_only, secure, multiline;
  double numeric_value, min, max, step;
} BakeControlPatch;

typedef struct BakeCustomPayload {
  uint32_t custom_type_id;
  const uint8_t *utf8_ptr;
  size_t utf8_len;
  const float *floats_ptr;
  size_t floats_len;
  uint32_t accent_argb;
} BakeCustomPayload;

typedef struct BakeListConfig {
  uint32_t item_count;
  float item_height;
  uint8_t horizontal;
  uint32_t flags;
  float column_gap;
  float row_gap;
} BakeListConfig;

typedef struct BakeResolvedA11y {
  uint8_t role, heading_level;
  uint32_t flags;
  const uint8_t *label_ptr;
  size_t label_len;
  const uint8_t *value_ptr;
  size_t value_len;
  const uint8_t *test_id_ptr;
  size_t test_id_len;
  const uint8_t *hint_ptr;
  size_t hint_len;
} BakeResolvedA11y;

typedef struct BakeTextMeasureReq {
  const uint8_t *text_ptr;
  size_t text_len;
  const uint8_t *font_family_ptr;
  size_t font_family_len;
  float font_size;
  uint16_t weight;
  uint8_t italic, max_lines;
  float max_width, letter_spacing, line_height;
} BakeTextMeasureReq;

typedef struct BakeHttpReq {
  uint64_t request_id;
  const uint8_t *method_ptr;
  size_t method_len;
  const uint8_t *url_ptr;
  size_t url_len;
  const uint8_t *headers_json_ptr;
  size_t headers_json_len;
  const uint8_t *body_ptr;
  size_t body_len;
  uint32_t timeout_ms;
  uint8_t allow_http;
} BakeHttpReq;

typedef struct BakeModuleCall {
  uint64_t call_id;
  const uint8_t *module_ptr;
  size_t module_len;
  const uint8_t *method_ptr;
  size_t method_len;
  const uint8_t *args_json_ptr;
  size_t args_json_len;
} BakeModuleCall;

typedef struct BakePaintProperties {
  float opacity, filter_blur, backdrop_blur;
  int32_t z_index;
  uint8_t border_curve, background_clip, overflow_clip, flat;
} BakePaintProperties;

typedef struct BakeCHostVTable {
  void *ctx;
  void *(*create_view)(void *, BakeHostNodeKind, uint32_t custom_type);
  void (*release_view)(void *, void *);
  /* A child the parent already has moves to index, counted without it, and is not removed. */
  void (*insert_child)(void *, void *parent, void *child, uint32_t index);
  void (*remove_child)(void *, void *parent, void *child);
  void (*set_frame)(void *, void *, float x, float y, float w, float h);
  void (*set_visual)(void *, void *, const BakeResolvedVisual *);
  void (*set_transform)(void *, void *, const BakeTransform2D *, float ox, float oy);
  void (*set_text)(void *, void *, const BakeResolvedTextRuns *);
  void (*set_image)(void *, void *, const BakeResolvedImage *);
  void (*set_control)(void *, void *, const BakeControlPatch *);
  void (*set_custom)(void *, void *, const BakeCustomPayload *);
  void (*set_sticky)(void *, void *, const BakeStickyConstraint *); /* NULL clears */
  void (*set_scroll_to)(void *, void *, float x, float y, uint8_t animated);
  void (*set_transform_direct)(void *, void *, const BakeTransform2D *, float ox, float oy);
  void (*set_opacity_direct)(void *, void *, float opacity);
  void (*set_list_config)(void *, void *, const BakeListConfig *);
  void (*list_scroll_to)(void *, void *, float offset, uint8_t animated);
  void (*set_handlers)(void *, void *, uint64_t node_id, uint32_t mask);
  void (*set_a11y)(void *, void *, const BakeResolvedA11y *);
  /* 0 blur, 1 focus, 2 focus with the keyboard left closed, 3 focused already, open the keyboard. Treat every other value as 1. */
  void (*set_focus)(void *, void *, uint8_t focused);
  void (*on_commit_end)(void *);
  BakeHostSize (*measure_text)(void *, const BakeTextMeasureReq *);
  void (*request_frame)(void *);
  void (*start_http)(void *, const BakeHttpReq *);
  void (*invoke_module)(void *, const BakeModuleCall *);
  /* Borrowed for this call. NULL properties link one existing slot at index.
   * Otherwise count items precede the stop bytes. Zero items retain local paint. */
  void (*apply_paint)(void *, void *, const BakePaintProperties *, const BakePaintItem *,
                      uint32_t count, size_t bytes, uint32_t index);
  /* New insets, in points, for the text of the last set_text. NULL gets set_text instead. */
  void (*set_text_insets)(void *, void *, float top, float right, float bottom, float left);
  /* How far a scroll view can scroll, in points: once for a new view, then when it changed. After the frames of a
   * commit and before a set_scroll_to for that range. Not for the root. */
  void (*set_scroll_range)(void *, void *, float x, float y);
} BakeCHostVTable;

/* Main thread, non-reentrant. The table is copied. Keep ctx and the borrowed
 * root view alive through free. Use nodes only with their owning native doc,
 * never with legacy bake_node_* functions. Origins are percentages. */
typedef struct BakeNativeDoc BakeNativeDoc;
BakeNativeDoc *bake_native_doc_new(const BakeCHostVTable *, void *root_view);
void bake_native_doc_free(BakeNativeDoc *);
/* Available with the hermes feature. Free the runtime before freeing its document. */
bake_jsi_runtime *bake_native_jsi_runtime_new(BakeNativeDoc *, const bake_jsi_env_c *,
                                            float viewport_w, float viewport_h, float dpr);
bake_node *bake_native_doc_root(BakeNativeDoc *);
/* Use the full generational ID supplied to set_handlers. The result is borrowed
 * until removal or doc_free. Unknown and expired IDs return NULL. */
bake_node *bake_native_doc_node_by_id(BakeNativeDoc *, uint64_t id);
/* Returns whether the current frame has a JS observer. */
bool bake_native_doc_keyboard(BakeNativeDoc *, double height, double target, double inset,
                              double progress, double duration, uint8_t phase, bool visible);
bake_commit_stats bake_native_doc_commit(BakeNativeDoc *, float w, float h);
int32_t bake_native_doc_load_baked(BakeNativeDoc *, const uint8_t *, size_t);
void bake_native_doc_set_environment(BakeNativeDoc *, uint8_t dark, float dpr, uint8_t rtl,
                                    const char *locale, size_t locale_len);
/* Separate from BakeCHostVTable.ctx. Keep ctx and callbacks live through replacement
 * or free. Copy borrowed inputs and dispatch motion events only after tick returns. */
typedef uint8_t (*BakeNativeFontMetrics)(void *, float, uint16_t, float *, float *, float *);
typedef void (*BakeNativeMotionEnd)(void *, bake_node *, uint8_t, const uint8_t *, size_t, double);
typedef void (*BakeNativeBackgroundImage)(void *, void *, const uint8_t *, size_t, const bake_bg_image_spec *);
void bake_native_doc_set_hooks(BakeNativeDoc *, void *ctx, BakeNativeFontMetrics,
                              BakeNativeMotionEnd, BakeNativeBackgroundImage);
#ifdef __APPLE__
/// Host-installed styled text measurement callback receiving CSS `font-family` CSV, `italic`,
/// and `font-variant-numeric` bitmask (bit 0=`lnum`, bit 1=`onum`, bit 2=`pnum`, bit 3=`tnum`, bit 4=`zero`).
/// Returns true when a custom face or numeric variant handled the measurement; false falls back to `bake_host.measure_text`.
typedef bool (*BakeNativeStyledMeasure)(
    void *ctx,
    const char *families_csv,
    size_t families_len,
    const char *text,
    size_t text_len,
    float font_size,
    uint16_t weight,
    uint8_t italic,
    uint8_t max_lines,
    float max_w,
    uint8_t font_variant_numeric,
    float *out_w,
    float *out_h);

/// Host-installed styled font metrics callback receiving CSS `font-family` CSV + `italic`.
/// Returns true when a custom face handled the metrics; false falls back to `bake_host.font_metrics`.
typedef bool (*BakeNativeStyledMetrics)(
    void *ctx,
    const char *families_csv,
    size_t families_len,
    float font_size,
    uint16_t weight,
    uint8_t italic,
    float *out_ascent,
    float *out_descent,
    float *out_normal_line_height);

/// Host-installed width of the sign that a cut line ends in (`text`, "…"), for the glyph the host draws
/// there. Any other text goes to `BakeNativeStyledMeasure`, also a "…" in it.
/// Returns false to have it measured as text.
typedef bool (*BakeNativeEllipsisWidth)(
    void *ctx,
    const char *families_csv,
    size_t families_len,
    const char *text,
    size_t text_len,
    float font_size,
    uint16_t weight,
    uint8_t italic,
    uint8_t font_variant_numeric,
    float *out_w);

/// Called for each view whose CSS paint effects / complex gradients changed since the last sync.
/// `rgba` is `width * height * 4` bytes of premultiplied RGBA8 (valid only during the callback).
/// `pad_*` are outsets in CSS points (exact device-pixel multiples).
typedef void (*BakeNativePaint)(
    void *ctx,
    void *view,
    float pad_left,
    float pad_top,
    float pad_right,
    float pad_bottom,
    uint32_t width,
    uint32_t height,
    const uint8_t *rgba,
    size_t rgba_len);

/// Called when a view no longer needs an effects bitmap.
typedef void (*BakeNativeClearPaint)(void *ctx, void *view);

/// Called for each text/control/input/textarea view whose `font-family`, `font-synthesis`,
/// `text-shadow`, `font-variant-numeric`, or `text-underline-offset` changed since the last sync.
/// `underline_offset_px` is `NAN` when `auto`, or finite CSS px otherwise.
typedef void (*BakeNativeTypography)(
    void *ctx,
    void *view,
    const char *families_csv,
    size_t families_len,
    uint8_t font_synthesis,
    const char *text_shadow_spec,
    size_t text_shadow_len,
    uint8_t font_variant_numeric,
    float underline_offset_px);

/* Own one style context per document. Install after set_hooks. Ordinary hooks
 * receive the style handle and recover their original context with style_context.
 * Styled measurement and paint callbacks receive the original context directly.
 * Free the handle after the document. */
typedef struct BakeNativeStyle BakeNativeStyle;
BakeNativeStyle *bake_native_doc_set_styled_text_hooks(
    BakeNativeDoc *, BakeNativeStyledMeasure, BakeNativeStyledMetrics, BakeNativeEllipsisWidth);
/// The advances of 'x' and '0' in the font a CSS `font-family` CSV resolves to (empty: the default
/// font), in CSS px. Do not round them: a text field multiplies them by its `size`.
typedef bool (*BakeNativeCharAdvances)(
    void *ctx,
    const char *families_csv,
    size_t families_len,
    float font_size,
    uint16_t weight,
    uint8_t italic,
    float *out_x,
    float *out_zero);
void bake_native_doc_set_char_advances_hook(BakeNativeDoc *, BakeNativeStyle *, BakeNativeCharAdvances);
/// Write the advance of each UTF-16 unit of a word that reads from left to right, in CSS px, in the order
/// of the text, without rounding. Shape the word as a whole, with the attributes it is measured with. The
/// first unit of a glyph that stands for several gets all of its advance, and the others get 0. Letter
/// spacing is not in it: the core adds it. The core asks for a word that is cut, right after its measure.
typedef bool (*BakeNativeWordAdvances)(
    void *ctx,
    const char *families_csv,
    size_t families_len,
    const char *text,
    size_t text_len,
    float font_size,
    uint16_t weight,
    uint8_t italic,
    uint8_t font_variant_numeric,
    float *out_advances,
    size_t units);
void bake_native_doc_set_word_advances_hook(BakeNativeDoc *, BakeNativeStyle *, BakeNativeWordAdvances);
/// Write the size that the platform draws its switch in, in CSS px, or return false. The core asks once
/// per document, at its first switch. Install after set_hooks.
typedef bool (*BakeNativeSwitchSize)(float *out_width, float *out_height);
void bake_native_doc_set_switch_size_hook(BakeNativeDoc *, BakeNativeSwitchSize);
void *bake_native_style_context(const BakeNativeStyle *);
void bake_native_style_free(BakeNativeStyle *);
void bake_native_doc_apply_effects(const BakeNativeDoc *, BakeNativeStyle *, float dpr,
                                   BakeNativePaint, BakeNativeClearPaint, BakeNativeTypography);
#endif

void bake_native_doc_invalidate_font_metrics(BakeNativeDoc *);
void bake_native_node_set_transform_direct(BakeNativeDoc *, bake_node *, const BakeTransform2D *,
                                          float ox, float oy);
void bake_native_node_set_opacity_direct(BakeNativeDoc *, bake_node *, float opacity);
void bake_native_node_list_scroll_to(BakeNativeDoc *, bake_node *, float offset, uint8_t animated);
/* Enqueue feedback until the current Rust call returns. Viewport dimensions
 * come from layout. Report the offset and virtual content extent separately. */
void bake_native_doc_set_scroll_offset(BakeNativeDoc *, bake_node *, float x, float y);
void bake_native_doc_set_list_content_size(BakeNativeDoc *, bake_node *list, float width, float height);
/* slot_view is the native child view handle. A negative row unbinds it. */
void bake_native_doc_set_list_slot_layout(BakeNativeDoc *, bake_node *list, void *slot_view,
                                         int32_t row, float x, float y);

/* Use only nodes borrowed from this document. Free returned strings with bake_core_string_free. */
typedef void (*BakeNativeCanvasPresenter)(void *, void *, uint32_t, uint32_t, const uint8_t *);
void bake_native_doc_set_canvas_presenter(BakeNativeDoc *doc, BakeNativeCanvasPresenter present);
int      bake_native_doc_load_baked_with_params(BakeNativeDoc *doc, const uint8_t *bytes, size_t len,
                                                 uint64_t expected_hbc_identity,
                                                 const char *params_utf8, size_t params_len);
void     bake_native_doc_set_viewport(BakeNativeDoc *doc, float w, float h);
void     bake_native_doc_set_root_insets(BakeNativeDoc *doc, float top, float right, float bottom, float left);
void     bake_native_doc_set_font_scale(BakeNativeDoc *doc, float font_scale);
void     bake_native_doc_commit_current(BakeNativeDoc *doc, bake_commit_stats *out);
uint32_t bake_native_doc_drain_release_queue(BakeNativeDoc *doc);
void     bake_native_doc_set_external_chrome(BakeNativeDoc *doc, uint8_t external_header, uint8_t external_tabbar);
/* Whether the host makes the root as high as bake_native_node_content_height. */
void     bake_native_doc_set_wraps_content(BakeNativeDoc *doc, uint8_t wraps);
int      bake_native_doc_set_stylesheet(BakeNativeDoc *doc, const char *key, size_t key_len,
                                 const char *css, size_t css_len);
void     bake_native_doc_note_key_down(BakeNativeDoc *doc, uint8_t shortcut);
/* step: 0 cancel, 1 to 3 lands on the page, a dialog or a sheet, 4 lift, 5 wake-up.
 * facts: bit 0 mouse, 1 it stopped a coasting scroll, 2 a host scroll view around it can scroll.
 * Returns bit 0 commit now, 1 wanted, then send to target_id: 2 pressout, 3 pressin, 4 pressoutside.
 * From bit 8: the delay in ms of the one wake-up, 0 for none. */
uint32_t bake_native_doc_touch(BakeNativeDoc *doc, float x, float y, uint8_t step, uint8_t facts,
                               uint64_t now_ms, uint64_t *target_id);
/* The number of running animations. The bit is set when bake_native_doc_take_layout_report has something to give. */
#define BAKE_MOTION_LAYOUT_REPORT 0x80000000u
/* This bit is set when a frame changed something behind a backdrop-filter. */
#define BAKE_MOTION_GLASS_REFRESH 0x40000000u
uint32_t bake_native_doc_tick_motion(BakeNativeDoc *doc, double now_ms);
void     bake_native_doc_set_modal_viewport(BakeNativeDoc *doc, float w, float h, float top, float right, float bottom, float left);
void     bake_native_doc_clear_modal_viewport(BakeNativeDoc *doc);
uint8_t  bake_native_doc_dismiss_top_overlay(BakeNativeDoc *doc);
bake_node *bake_native_node_create(BakeNativeDoc *doc, uint32_t kind);
void     bake_native_node_set_style(bake_node *node, uint16_t key, double value, uint8_t unit);
void     bake_native_node_set_intrinsic_size(bake_node *node, float w, float h);
void     bake_native_node_set_text(bake_node *node, const char *text, size_t len);
void     bake_native_node_set_attr(bake_node *node, const char *name, size_t name_len,
                                  const char *value, size_t value_len);
void     bake_native_node_remove(bake_node *parent, bake_node *child);
void     bake_native_node_set_handlers(bake_node *node, uint32_t mask);
void     bake_native_node_hide_overlay(bake_node *node);
void     bake_native_node_insert(bake_node *parent, bake_node *child, bake_node *before);
uint32_t bake_native_doc_live_node_count(const BakeNativeDoc *doc);
void    *bake_native_doc_view_by_id(const BakeNativeDoc *doc, const char *id_utf8, size_t id_len);
bake_node *bake_native_doc_hit_test(const BakeNativeDoc *doc, float x, float y);
uint8_t  bake_native_doc_has_active_motion(const BakeNativeDoc *doc);
uint8_t  bake_native_doc_take_layout_report(BakeNativeDoc *doc);
uint32_t bake_native_doc_root_bg_argb(const BakeNativeDoc *doc);
/* The Canvas color of the document's color-scheme, always opaque: what the window paints behind a page
   without a color of its own (page_argb 0). */
uint32_t bake_native_doc_canvas_argb(const BakeNativeDoc *doc);
/* Whether text over the top of page (null: the document root), and text in a bar over it, needs
   light colors. bar_argb is the bar's own background, 0 when the page shows through. window_argb is
   an opaque color the host app painted the window with, 0 for the canvas: it shows where the page has no color.
   page_argb: the opaque color that paints the page (html's and body's counts), 0 when it is not one color. */
typedef struct { bool page_is_dark; bool bar_is_dark; uint32_t page_argb; } bake_page_look;
bake_page_look bake_native_doc_page_look(const BakeNativeDoc *doc, const bake_node *page, uint32_t bar_argb, uint32_t window_argb);
/* A number of this document that changes when an answer of bake_native_doc_page_look may have.
   Valid until the document is freed: read it instead of asking again. */
const uint64_t *bake_native_doc_page_look_version(const BakeNativeDoc *doc);
/* The host shows this page on a screen of its own, so it no longer answers for the page under it. */
void     bake_native_node_set_on_own_screen(bake_node *page);
uint8_t  bake_native_doc_root_scroll_locked(const BakeNativeDoc *doc);
void    *bake_native_node_scroll_view(const bake_node *node, float *interval, bool *paging,
                                      bool *horizontal, bool *drag_events);
uint32_t bake_native_doc_overlay_backdrop_argb(const BakeNativeDoc *doc);
void    *bake_native_doc_top_overlay_view(const BakeNativeDoc *doc);
uint8_t  bake_native_doc_has_modal(const BakeNativeDoc *doc);
void    *bake_native_doc_top_modal_view(const BakeNativeDoc *doc);
uint8_t  bake_native_doc_top_overlay_is_modal(const BakeNativeDoc *doc);

typedef struct {
  void    *view;
  float    x;
  float    y;
  float    width;
  float    height;
  uint8_t  is_modal;
  uint8_t  explicit_layer;
  uint8_t  trap_focus;
  uint8_t  in_window; /* a modal, or a layer above one */
} bake_overlay_entry;

uint32_t bake_native_doc_overlay_count(const BakeNativeDoc *doc);
uint8_t  bake_native_doc_overlay_at(const BakeNativeDoc *doc, uint32_t index, bake_overlay_entry *out);
bake_node *bake_native_doc_light_dismiss_target(const BakeNativeDoc *doc, const bake_node *hit);
void    *bake_native_doc_open_sheet_view(const BakeNativeDoc *doc);
float    bake_native_node_content_height(const BakeNativeDoc *doc);
/* What the page scrolls over. Without `scrolls_sideways` only a command of the app moves it sideways. */
typedef struct { float width; float height; bool scrolls_sideways; } bake_page_extent;
bake_page_extent bake_native_doc_page_extent(const BakeNativeDoc *doc);
uint32_t bake_native_node_list_flags(const bake_node *node);
void     bake_native_node_get_rect(const bake_node *node, bake_frame *out);
char       *bake_native_doc_layout_dump_json(BakeNativeDoc *doc);
char       *bake_native_doc_a11y_json(const BakeNativeDoc *doc);
char       *bake_native_node_a11y_error_message(const bake_node *node);
uint8_t bake_native_node_control_kind(const bake_node *node);
uint32_t bake_native_node_view_kind(const bake_node *node);
void    *bake_native_node_view(const bake_node *node);
bake_node *bake_native_node_first_child(const bake_node *node);
bake_node *bake_native_node_next_sibling(const bake_node *node);

/// Returns the mounted host `UIView *` for a `node_ptr` reported in `bake_native_doc_layout_dump_json`.
void *bake_native_doc_node_view(const BakeNativeDoc *doc, uintptr_t node_ptr);

/// Returns the required capacity. An undersized buffer is left untouched.
size_t bake_native_node_list_full_width_rows(const bake_node *list, int32_t *out, size_t capacity);

/// The rows of a `<bake-list>` that came or went since the command `last_seq`. Writes the number of the
/// newest command, which is where a new view starts (it asks with `UINT32_MAX`), the old and the new index
/// of the row that keeps its place (-1 for none, -2 when the list stays at its start), and
/// `[at, removed, added]` for each run. Returns how many numbers the runs have, or -1 when nothing changed.
/// With too little room the runs are not written; call again with enough.
int32_t bake_native_node_list_rows(
    const bake_node *list,
    uint32_t last_seq,
    uint32_t *out_seq,
    int32_t *out_old_row,
    int32_t *out_new_row,
    uint32_t *out_edits,
    size_t capacity);

/// The rows of a `<bake-list>` that got another item since the change `last_seq`, as `[from, until]` for each
/// run. They count in the rows of now. Writes the number of the newest change, which is where a new view starts
/// (it asks with `UINT32_MAX`). Returns how many numbers the runs have. With too little room none is written.
size_t bake_native_node_list_items(
    const bake_node *list,
    uint32_t last_seq,
    uint32_t *out_seq,
    uint32_t *out_rows,
    size_t capacity);

/// Which of the rows that are 0 high have a cell, in order. `runs` has `[from, until]` for each run of them and
/// `tops` its place. `marked` has the rows that are to be measured again, in order. Returns how many rows it
/// wrote: never more than `run_count + limit`, which `out_rows` has room for. `out_near` gets `[from, until]`, the runs
/// up to a viewport away. With more of them than `limit` some have no slot, and the answer has exactly one row of each
/// run, in the same places. `edge` is the answer of `bake_native_list_view_edge`.
size_t bake_native_list_empty_rows(
    const uint32_t *runs,
    const float *tops,
    size_t run_count,
    const uint32_t *marked,
    size_t marked_count,
    float offset,
    float viewport,
    float max_scroll,
    bool inverted,
    float edge,
    size_t limit,
    uint32_t *out_rows,
    uint32_t *out_near);

/// Facts of a row that is laid out, for `bake_native_list_slot_need`. `OTHER_RUN`: it is closed and in another run than the
/// closed row before it, though no row between them is laid out. `BESIDE`: it is outside the view.
#define BAKE_LIST_ROW_HAS_SLOT 1u
#define BAKE_LIST_ROW_CLOSED 2u
#define BAKE_LIST_ROW_OTHER_RUN 4u
#define BAKE_LIST_ROW_BESIDE 8u

/// The slots that a list asks for, as `[slot, row]` for each, the last slot first. `laid_out` has `[row, facts]` for each
/// of its `count` rows, in order. `closed` has a row of each closed run near the screen that has no slot, and
/// `short_runs` of these runs get none of the `slots`. `asked` is the number of slots of the last ask. Returns how many
/// slots it wrote, 0 when the need is no larger than the last one: never more than `count + closed_count`, which
/// `out_asks` has room for. A list asks only while it lacks a slot and each row with one has its height.
size_t bake_native_list_slot_need(
    const uint32_t *laid_out,
    size_t count,
    const uint32_t *closed,
    size_t closed_count,
    size_t short_runs,
    size_t slots,
    size_t asked,
    uint32_t *out_asks);

/// What a scroll of the app goes on to while the rows on the way get their heights. `request` is a row,
/// `BAKE_LIST_GOAL_END` or `BAKE_LIST_GOAL_OFFSET`. The answer is a row, `BAKE_LIST_GOAL_NONE`, `BAKE_LIST_GOAL_END`
/// or `BAKE_LIST_GOAL_PINNED`.
int32_t bake_native_list_goal_start(int32_t request, bool sticky, float target, float max_scroll);

/// The goal after rows came or went, or after their number changed. `edits` has `[at, removed, added]` for each run,
/// `numbers` in all.
int32_t bake_native_list_goal_after_rows(
    int32_t goal,
    const uint32_t *edits,
    size_t numbers,
    uint32_t count,
    bool stays_at_start);

/// Whether the list is at its goal for good. `measured`: each row in view has its own height.
bool bake_native_list_goal_is_over(int32_t goal, bool moving, float viewport, bool measured);

/// A row is in view with more than this much of it. `pixel` is the size of a device pixel for a host that loses one
/// when it rounds an offset, and 0 for the others.
float bake_native_list_view_edge(float pixel);

/// Opaque handle to a core-owned `MasonryLayout` (`bake_core::list_masonry::MasonryLayout`).
typedef struct BakeMasonryHandle BakeMasonryHandle;

BakeMasonryHandle *bake_native_masonry_new(
    uint32_t item_count,
    float default_height,
    bool dynamic_height,
    uint32_t num_columns,
    float column_gap,
    float row_gap);
void bake_native_masonry_free(BakeMasonryHandle *handle);
float bake_native_masonry_sync_config(
    BakeMasonryHandle *handle,
    uint32_t item_count,
    float default_height,
    bool dynamic_height,
    uint32_t num_columns,
    float column_gap,
    float row_gap,
    float scroll_y,
    float viewport_h,
    float edge);
float bake_native_masonry_set_full_width_rows(
    BakeMasonryHandle *handle,
    const int32_t *rows,
    size_t count,
    float scroll_y,
    float viewport_h,
    float edge);
float bake_native_masonry_apply_edits(
    BakeMasonryHandle *handle,
    const uint32_t *edits,
    size_t numbers,
    uint32_t new_count,
    float scroll_y,
    float viewport_h,
    int32_t keep_old,
    int32_t keep_new);
bool bake_native_masonry_set_measured(
    BakeMasonryHandle *handle,
    uint32_t row,
    float measured_h,
    float scroll_y,
    float viewport_h,
    float edge,
    bool may_change,
    float *out_scroll_y);
size_t bake_native_masonry_items_in_band(
    BakeMasonryHandle *handle,
    float min_y,
    float max_y,
    float viewport_w,
    int32_t *out_indices,
    float *out_frames,
    size_t cap);
void bake_native_masonry_item_frame(
    const BakeMasonryHandle *handle,
    uint32_t row,
    float viewport_w,
    float *out_x,
    float *out_y,
    float *out_w,
    float *out_h);
float bake_native_masonry_total_height(const BakeMasonryHandle *handle);
float bake_native_masonry_column_width(const BakeMasonryHandle *handle, float viewport_w);
int32_t bake_native_masonry_top_anchor(
    const BakeMasonryHandle *handle,
    float scroll_y,
    float viewport_h,
    float edge);
bool bake_native_masonry_is_measured(const BakeMasonryHandle *handle, uint32_t row);

/// Reads the optional `<bake-list>` command of `scrollToIndex` and `scrollToEnd`: a row, or `BAKE_LIST_GOAL_END`.
void bake_native_node_list_commands(
    const bake_node *list,
    uint32_t *out_scroll_seq,
    int32_t *out_scroll_goal,
    uint8_t *out_scroll_animated);

/* The store copies all inputs. Callbacks are synchronous, non-reentrant, and
 * borrow their data until return. Serialize access and invalidate before free
 * to abort active transports and notify attached streams. */
typedef struct BakePrefetchStoreHandle BakePrefetchStoreHandle;
typedef struct BakePrefetchBytes {
  const uint8_t *ptr;
  size_t len;
} BakePrefetchBytes;
typedef struct BakePrefetchHeader {
  BakePrefetchBytes name, value;
} BakePrefetchHeader;
typedef struct BakePrefetchHeaders {
  const BakePrefetchHeader *ptr;
  size_t len;
} BakePrefetchHeaders;
typedef struct BakePrefetchRequest {
  BakePrefetchBytes method, canonical_url, credentials, body;
  BakePrefetchHeaders declared, injected, refreshed;
  uint64_t ttl_ms;
} BakePrefetchRequest;
typedef struct BakePrefetchHead {
  int32_t status;
  BakePrefetchHeaders headers;
  BakePrefetchBytes final_url;
  uint8_t redirected;
} BakePrefetchHead;
typedef struct BakePrefetchCallbacks {
  void *ctx;
  void (*head)(void *, uint32_t stream, const BakePrefetchHead *);
  void (*chunk)(void *, uint32_t stream, BakePrefetchBytes);
  void (*end)(void *, uint32_t stream);
  void (*error)(void *, uint32_t stream, BakePrefetchBytes);
  void (*abort)(void *, uint64_t id);
} BakePrefetchCallbacks;

/// One face of a font family, as the host read it from the file or the `@font-face` rule.
typedef struct {
  uint16_t weight_min;
  uint16_t weight_max;
  /* 0 upright, 1 italic, 2 oblique. */
  uint8_t slant;
  /* OS/2 usWidthClass, 1 to 9; 5 is normal, and so is 0. */
  uint8_t width_class;
  /* The value of the wdth axis, 100 is normal. Goes before width_class; 0 without the axis. */
  float width_percent;
} BakeNativeFontFace;
/// Writes the indices of the faces that draw `weight` and `italic` (CSS Fonts 4), last declared
/// first, and returns how many there are. `out` has room for `count` indices.
size_t bake_native_match_font_faces(const BakeNativeFontFace *faces, size_t count, uint16_t weight,
                                    uint8_t italic, size_t *out);

BakePrefetchStoreHandle *bake_prefetch_store_new(const BakePrefetchCallbacks *);
void bake_prefetch_store_free(BakePrefetchStoreHandle *);
/* Returns a transport ID or zero for invalid input. */
uint64_t bake_prefetch_store_start(BakePrefetchStoreHandle *, const BakePrefetchRequest *);
/* Returns 1 if the transport accepted the replacement headers, otherwise 0. */
uint8_t bake_prefetch_store_set_refreshed_headers(BakePrefetchStoreHandle *, uint64_t transport_id,
                                                 const BakePrefetchHeader *, size_t);
/* 0 miss, 1 replayed, 2 attached. Supply the requesting stream's headers in declared. */
uint8_t bake_prefetch_store_claim(BakePrefetchStoreHandle *, const BakePrefetchRequest *, uint32_t stream);
/* Same result, and sets transport to the attached task ID or zero. */
uint8_t bake_prefetch_store_claim_transport(BakePrefetchStoreHandle *, const BakePrefetchRequest *,
                                            uint32_t stream, uint64_t *transport);
/* Returns the transport ID to cancel, or zero. */
uint64_t bake_prefetch_store_cancel_stream(BakePrefetchStoreHandle *, uint32_t stream);
void bake_prefetch_store_on_head(BakePrefetchStoreHandle *, uint64_t, const BakePrefetchHead *);
void bake_prefetch_store_on_chunk(BakePrefetchStoreHandle *, uint64_t, const uint8_t *, size_t);
void bake_prefetch_store_on_complete(BakePrefetchStoreHandle *, uint64_t);
void bake_prefetch_store_on_error(BakePrefetchStoreHandle *, uint64_t, BakePrefetchBytes);
/* Drops completed buffers and calls abort only for unfinished unclaimed requests. */
void bake_prefetch_store_discard_unclaimed(BakePrefetchStoreHandle *);
void bake_prefetch_store_invalidate_all(BakePrefetchStoreHandle *);

#ifdef __cplusplus
}
#endif
#endif
