//! Direct2D drawing of shaped lines: one glyph run per item piece of a line, in visual order
//! (UAX #9 rule L2 over the pieces' resolved levels), plus underline and line-through
//! rectangles from the face's design metrics.
//!
//! Color fonts (Segoe UI Emoji, which the system font fallback picks for emoji): every run first
//! goes through `IDWriteFactory4::TranslateColorGlyphRun`. A run with color glyphs is drawn layer
//! by layer: COLR layers and plain outlines with `DrawGlyphRun` in the layer's palette color (or
//! the text color), bitmap glyphs (PNG / JPEG / TIFF / BGRA) with
//! `ID2D1DeviceContext4::DrawColorBitmapGlyphRun` and SVG glyphs with `DrawSvgGlyphRun`. A run
//! without color glyphs (`DWRITE_E_NOCOLOR`), or a target that is not an `ID2D1DeviceContext4`,
//! is drawn as before: one `DrawGlyphRun` in the text color (Segoe UI Emoji's monochrome
//! outlines). Only drawing changes: glyphs, advances and offsets are the shaped ones, so
//! measurement and line breaking are the same.

use std::ops::Range;

use bake_text::{LineBox, PaintTarget};
use windows::Win32::Graphics::Direct2D::Common::{D2D_RECT_F, D2D1_COLOR_F};
use windows::Win32::Graphics::Direct2D::{
    D2D1_COLOR_BITMAP_GLYPH_SNAP_OPTION_DEFAULT, ID2D1DeviceContext4, ID2D1RenderTarget, ID2D1SolidColorBrush, ID2D1SvgGlyphStyle,
};
use windows::Win32::Graphics::DirectWrite::*;
use windows::core::Interface;
use windows_numerics::Vector2;

use crate::backend::{DwParagraph, Item};

/// Draws `lines` into the `ID2D1RenderTarget` whose COM pointer is `target` (between
/// `BeginDraw` and `EndDraw`).
pub(crate) fn draw(factory: &IDWriteFactory4, p: &DwParagraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
    let Some(rt) = (unsafe { ID2D1RenderTarget::from_raw_borrowed(&target.0) }) else { return };
    let color = ColorGlyphs { factory, dc: rt.cast::<ID2D1DeviceContext4>().ok() };
    let base = crate::bidi::base_level(p.rtl);
    for line in lines {
        let l1_start = crate::bidi::trailing_l1_start(&p.text, line.start..line.end);
        let mut pieces: Vec<(u8, (&Item, Range<usize>))> = Vec::new();
        for item in &p.items {
            if item.range.start >= line.end || item.range.end <= line.start {
                continue;
            }
            let sub = item.range.start.max(line.start)..item.range.end.min(line.end);
            let (first, second) = crate::bidi::split_for_l1(sub, item.level, l1_start, base);
            for (r, lvl) in [first, second].into_iter().flatten() {
                let g = item.glyph_range(r);
                if !g.is_empty() {
                    pieces.push((lvl, (item, g)));
                }
            }
        }
        crate::bidi::reorder_levels(&mut pieces);
        let mut x = (origin.0 + line.x) as f32;
        let baseline = (origin.1 + line.baseline) as f32;
        for (_, (item, g)) in pieces {
            x += draw_piece(rt, &color, item, g, x, baseline);
        }
    }
}

/// What color glyph drawing needs: the factory that splits runs into color layers and the target
/// as an `ID2D1DeviceContext4` (None: monochrome outlines only).
struct ColorGlyphs<'a> {
    factory: &'a IDWriteFactory4,
    dc: Option<ID2D1DeviceContext4>,
}

/// The glyph image formats a run may be translated into. COLR v1 paint trees are not asked for:
/// Segoe UI Emoji also has COLR v0 layers, which `DrawGlyphRun` draws.
const COLOR_FORMATS: DWRITE_GLYPH_IMAGE_FORMATS = DWRITE_GLYPH_IMAGE_FORMATS(
    DWRITE_GLYPH_IMAGE_FORMATS_TRUETYPE.0
        | DWRITE_GLYPH_IMAGE_FORMATS_CFF.0
        | DWRITE_GLYPH_IMAGE_FORMATS_COLR.0
        | DWRITE_GLYPH_IMAGE_FORMATS_SVG.0
        | DWRITE_GLYPH_IMAGE_FORMATS_PNG.0
        | DWRITE_GLYPH_IMAGE_FORMATS_JPEG.0
        | DWRITE_GLYPH_IMAGE_FORMATS_TIFF.0
        | DWRITE_GLYPH_IMAGE_FORMATS_PREMULTIPLIED_B8G8R8A8.0,
);

/// Draws `run` at `origin` layer by layer when it has color glyphs. Returns false when it has
/// none (or the target cannot draw them): the caller draws it in the text color.
fn draw_color_run(color: &ColorGlyphs<'_>, brush: &ID2D1SolidColorBrush, text: D2D1_COLOR_F, origin: Vector2, run: &DWRITE_GLYPH_RUN) -> bool {
    let Some(dc) = color.dc.as_ref() else { return false };
    // DWRITE_E_NOCOLOR (or any failure): no color glyphs in this run.
    let Ok(layers) =
        (unsafe { color.factory.TranslateColorGlyphRun(origin, run, None, COLOR_FORMATS, DWRITE_MEASURING_MODE_NATURAL, None, 0) })
    else {
        return false;
    };
    let has = |format: DWRITE_GLYPH_IMAGE_FORMATS, bit: DWRITE_GLYPH_IMAGE_FORMATS| format.0 & bit.0 != 0;
    while unsafe { layers.MoveNext() }.is_ok_and(|more| more.as_bool()) {
        let Ok(layer) = (unsafe { layers.GetCurrentRun() }) else { break };
        let layer = unsafe { &*layer };
        let at = Vector2 { X: layer.Base.baselineOriginX, Y: layer.Base.baselineOriginY };
        let glyphs = &layer.Base.glyphRun;
        // A layer's format can carry the outline bit too (COLR layers come as TRUETYPE | COLR).
        let format = layer.glyphImageFormat;
        let bitmap = [
            DWRITE_GLYPH_IMAGE_FORMATS_PNG,
            DWRITE_GLYPH_IMAGE_FORMATS_JPEG,
            DWRITE_GLYPH_IMAGE_FORMATS_TIFF,
            DWRITE_GLYPH_IMAGE_FORMATS_PREMULTIPLIED_B8G8R8A8,
        ]
        .into_iter()
        .find(|&bit| has(format, bit));
        unsafe {
            if let Some(bitmap) = bitmap {
                dc.DrawColorBitmapGlyphRun(bitmap, at, glyphs, layer.measuringMode, D2D1_COLOR_BITMAP_GLYPH_SNAP_OPTION_DEFAULT);
            } else if has(format, DWRITE_GLYPH_IMAGE_FORMATS_SVG) {
                brush.SetColor(&text);
                dc.DrawSvgGlyphRun(at, glyphs, brush, None::<&ID2D1SvgGlyphStyle>, 0, layer.measuringMode);
            } else {
                // A COLR layer in its palette color (index 0xFFFF: the text color), or a glyph
                // of the run without a color version, in the text color.
                let c = layer.Base.runColor;
                let fill = if has(format, DWRITE_GLYPH_IMAGE_FORMATS_COLR) && layer.Base.paletteIndex != 0xFFFF {
                    D2D1_COLOR_F { r: c.r, g: c.g, b: c.b, a: c.a * text.a }
                } else {
                    text
                };
                brush.SetColor(&fill);
                let rt: &ID2D1RenderTarget = dc;
                rt.DrawGlyphRun(at, glyphs, brush, layer.measuringMode);
            }
        }
    }
    unsafe { brush.SetColor(&text) };
    true
}

/// Draws the glyphs `g` of `item` with their left edge at `x`; returns their advance width.
fn draw_piece(rt: &ID2D1RenderTarget, color_glyphs: &ColorGlyphs<'_>, item: &Item, g: Range<usize>, x: f32, baseline: f32) -> f32 {
    let width: f32 = item.advances[g.clone()].iter().sum();
    let c = item.style.color;
    let color = D2D1_COLOR_F { r: c.r as f32, g: c.g as f32, b: c.b as f32, a: c.a as f32 };
    let Ok(brush) = (unsafe { rt.CreateSolidColorBrush(&color, None) }) else { return width };
    let run = DWRITE_GLYPH_RUN {
        // Borrowed without AddRef: the run does not outlive `item.font`. The face carries the
        // synthetic bold / oblique `font-synthesis` allows: outlines only, the shaped advances stay.
        fontFace: unsafe { std::mem::transmute_copy(item.font.draw_face(item.style.font_synthesis_weight, item.style.font_synthesis_style)) },
        fontEmSize: item.size,
        glyphCount: g.len() as u32,
        glyphIndices: item.glyphs[g.clone()].as_ptr(),
        glyphAdvances: item.advances[g.clone()].as_ptr(),
        glyphOffsets: item.offsets[g.clone()].as_ptr(),
        isSideways: false.into(),
        // Always use the shaping level (`item.level`) so glyph placement direction matches
        // `GetGlyphPlacements`; L1-adjusted levels only control UAX #9 L2 visual run order.
        bidiLevel: item.level as u32,
    };
    // Right-to-left runs draw leftwards from their right edge.
    let start = if item.level & 1 == 1 { x + width } else { x };
    let at = Vector2 { X: start, Y: baseline };
    if !draw_color_run(color_glyphs, &brush, color, at, &run) && !crate::mask::draw(rt, color_glyphs.factory, &brush, color, at, &run) {
        unsafe { rt.DrawGlyphRun(at, &run, &brush, DWRITE_MEASURING_MODE_NATURAL) };
    }
    let m = &item.font.metrics;
    let s = item.size / m.designUnitsPerEm as f32;
    let thickness = (m.underlineThickness as f32 * s).max(1.0);
    let decorate = |offset: f32| {
        let top = baseline - offset;
        let rect = D2D_RECT_F { left: x, top, right: x + width, bottom: top + thickness };
        unsafe { rt.FillRectangle(&rect, &brush) };
    };
    if item.style.underline {
        decorate(m.underlinePosition as f32 * s);
    }
    if item.style.line_through {
        decorate(m.strikethroughPosition as f32 * s);
    }
    width
}
