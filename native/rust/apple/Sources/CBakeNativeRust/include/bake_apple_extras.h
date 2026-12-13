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

/// Host-installed styled text measurement callback receiving CSS `font-family` CSV + `italic`.
/// Returns true when a custom face handled the measurement; false falls back to `bake_host.measure_text`.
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

/// Called for each text/control view whose `font-family`, `font-synthesis`, or `text-shadow`
/// changed since the last sync.
typedef void (*bake_apple_text_extras_cb)(
    void *ctx,
    void *view,
    const char *families_csv,
    size_t families_len,
    uint8_t font_synthesis,
    const char *text_shadow_spec,
    size_t text_shadow_len);

/// Installs Apple styled text callbacks on `doc` (`Doc::styled_measure` and `Doc::styled_font_metrics`).
void bake_apple_doc_install_styled_text(
    bake_doc *doc,
    bake_apple_styled_measure_fn measure_fn,
    bake_apple_styled_metrics_fn metrics_fn);

/// Called when a view's CSS `backdrop-filter: blur(<radius>px)` changes (`0` clears it).
typedef void (*bake_apple_backdrop_blur_cb)(void *ctx, void *view, float radius_pt);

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

/// Releases per-document CSS extras caches when `doc` is destroyed or reset.
void bake_apple_doc_release_extras(const bake_doc *doc);

/// Returns the mounted host `UIView *` for a `node_ptr` reported in `bake_doc_layout_dump_json`.
void *bake_apple_doc_node_view(const bake_doc *doc, uintptr_t node_ptr);

#ifdef __cplusplus
}
#endif

#endif /* BAKE_APPLE_EXTRAS_H */
