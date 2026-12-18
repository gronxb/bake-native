// Private Apple host CSS extras C ABI: shared pure-Rust CSS paint effects
// (box-shadow, outline, radial/conic gradients, CSS filter, background-clip) and
// styled @font-face / text-shadow hooks for BakeNativeKit.
// Implemented in native/rust/crates/bake-abi/src/apple_extras.rs; keep in sync.
#ifndef BAKE_APPLE_EXTRAS_H
#define BAKE_APPLE_EXTRAS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "bake_core.h"

#ifdef __cplusplus
extern "C" {
#endif

/// Host-installed styled text measurement callback receiving CSS `font-family` CSV, `italic`,
/// and `font-variant-numeric` bitmask (bit 0=`lnum`, bit 1=`onum`, bit 2=`pnum`, bit 3=`tnum`, bit 4=`zero`).
/// Returns true when a custom face or numeric variant handled the measurement; false falls back to `bake_host.measure_text`.
typedef bool (*bake_apple_styled_measure_fn)(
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
typedef bool (*bake_apple_styled_metrics_fn)(
    void *ctx,
    const char *families_csv,
    size_t families_len,
    float font_size,
    uint16_t weight,
    uint8_t italic,
    float *out_ascent,
    float *out_descent,
    float *out_normal_line_height);

/// Called for each view whose CSS paint effects / complex gradients changed since the last sync.
/// `rgba` is `width * height * 4` bytes of premultiplied RGBA8 (valid only during the callback).
/// `pad_*` are outsets in CSS points (exact device-pixel multiples).
typedef void (*bake_apple_effects_cb)(
    void *ctx,
    void *view,
    float pad_left,
    float pad_top,
    float pad_right,
    float pad_bottom,
    uint32_t width,
    uint32_t height,
    const uint8_t *rgba,
    size_t rgba_len,
    uint8_t suppress_children);

/// Called when a view no longer needs an effects bitmap.
typedef void (*bake_apple_clear_effects_cb)(void *ctx, void *view);

/// Called for each text/control/input/textarea view whose `font-family`, `font-synthesis`,
/// `text-shadow`, `font-variant-numeric`, `text-underline-offset`, or `::placeholder` color
/// changed since the last sync.
/// `underline_offset_px` is `NAN` when `auto`, or finite CSS px otherwise.
/// `placeholder_color_argb` is packed `0xAARRGGBB` when `has_placeholder_color != 0`.
typedef void (*bake_apple_text_extras_cb)(
    void *ctx,
    void *view,
    const char *families_csv,
    size_t families_len,
    uint8_t font_synthesis,
    const char *text_shadow_spec,
    size_t text_shadow_len,
    uint8_t font_variant_numeric,
    float underline_offset_px,
    uint32_t placeholder_color_argb,
    uint8_t has_placeholder_color);

/// Installs Apple styled text callbacks on `doc` (`Doc::styled_measure` and `Doc::styled_font_metrics`).
void bake_apple_doc_install_styled_text(
    bake_doc *doc,
    bake_apple_styled_measure_fn measure_fn,
    bake_apple_styled_metrics_fn metrics_fn);

/// Called when a view's CSS `backdrop-filter: blur(<radius>px)` changes (`0` clears it).
typedef void (*bake_apple_backdrop_blur_cb)(void *ctx, void *view, float radius_pt);

/// One per-line text fragment produced by `bake-core`'s multi-run CSS IFC (`inline_ifc.rs`),
/// positioned relative to the owning view's frame in CSS points.
typedef struct {
    float x;
    float y;
    float w;
    float h;
    float inset_top;
    float inset_right;
    float inset_bottom;
    float inset_left;
    const char *text;
    size_t text_len;
} bake_apple_inline_fragment;

/// Called when a text view's multi-run IFC fragments change (`count == 0` clears them).
typedef void (*bake_apple_inline_fragments_cb)(
    void *ctx,
    void *view,
    const bake_apple_inline_fragment *fragments,
    size_t count);

/// Resolved single-layer CSS `mask-image` specification forwarded to Apple hosts.
/// When `has_gradient != 0`, `grad_rgba` is `grad_width * grad_height * 4` bytes of straight RGBA8
/// (valid only during the callback). Otherwise `url` holds the mask image URL.
typedef struct {
    const char *url;
    size_t url_len;
    uint8_t size_mode;
    uint8_t repeat_mode;
    uint8_t width_auto;
    uint8_t height_auto;
    float width_pct;
    float width_px;
    float height_pct;
    float height_px;
    float pos_x_pct;
    float pos_x_px;
    float pos_y_pct;
    float pos_y_px;
    uint8_t mask_mode;
    uint8_t has_gradient;
    uint32_t grad_width;
    uint32_t grad_height;
    const uint8_t *grad_rgba;
    size_t grad_rgba_len;
} bake_apple_mask_spec;

/// Called when a view's CSS `mask-image` changes (`spec == NULL` clears the mask).
typedef void (*bake_apple_mask_cb)(
    void *ctx,
    void *view,
    const bake_apple_mask_spec *spec);

/// Opts `doc` into `bake-core`'s multi-run CSS IFC fragment layout (`Doc::supports_inline_fragments`).
void bake_apple_doc_set_supports_inline_fragments(bake_doc *doc, bool enabled);

/// Walks `doc` after a commit and emits cached CSS paint effect bitmaps and text extras.
void bake_apple_doc_sync_css_extras(
    const bake_doc *doc,
    void *ctx,
    float dpr,
    bake_apple_effects_cb on_effects,
    bake_apple_clear_effects_cb on_clear_effects,
    bake_apple_text_extras_cb on_text_extras);

/// Walks `doc` after a commit and emits cached CSS `backdrop-filter: blur(...)` radii.
void bake_apple_doc_sync_backdrop_blur(
    const bake_doc *doc,
    void *ctx,
    bake_apple_backdrop_blur_cb on_backdrop_blur);

/// Walks `doc` after a commit and emits cached multi-run CSS IFC text fragments.
void bake_apple_doc_sync_inline_fragments(
    const bake_doc *doc,
    void *ctx,
    bake_apple_inline_fragments_cb on_inline_fragments);

/// Walks `doc` after a commit and emits cached CSS `mask-image` specs.
void bake_apple_doc_sync_masks(
    const bake_doc *doc,
    void *ctx,
    float dpr,
    bake_apple_mask_cb on_mask);

/// Releases per-document CSS extras caches when `doc` is destroyed or reset.
void bake_apple_doc_release_extras(const bake_doc *doc);

/// Returns the mounted host `UIView *` for a `node_ptr` reported in `bake_doc_layout_dump_json`.
void *bake_apple_doc_node_view(const bake_doc *doc, uintptr_t node_ptr);

/// Reads optional `<bake-list>` prepend and scroll-to-index command attributes.
void bake_apple_node_list_commands(
    const bake_node *list,
    uint32_t *out_prepend_seq,
    uint32_t *out_prepend_delta,
    uint32_t *out_scroll_seq,
    uint32_t *out_scroll_index,
    uint8_t *out_scroll_animated);

#ifdef __cplusplus
}
#endif

#endif /* BAKE_APPLE_EXTRAS_H */
