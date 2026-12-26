//! Glyph outlines of a shaped paragraph (`TextBackend::outline`, SVG `<text>`):
//! `IDWriteFontFace::GetGlyphRunOutline` into a geometry sink that records path verbs.

use std::cell::RefCell;
use std::ops::Range;

use bake_text::OutlineVerb;
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::core::{Result, implement};
use windows_numerics::Vector2;

use crate::backend::{DwParagraph, Item};

#[implement(ID2D1SimplifiedGeometrySink)]
struct Sink {
    verbs: RefCell<Vec<OutlineVerb>>,
    origin: (f64, f64),
}

impl ID2D1SimplifiedGeometrySink_Impl for Sink_Impl {
    fn SetFillMode(&self, _: D2D1_FILL_MODE) {}
    fn SetSegmentFlags(&self, _: D2D1_PATH_SEGMENT) {}
    fn BeginFigure(&self, p: &Vector2, _: D2D1_FIGURE_BEGIN) {
        let (x, y) = self.origin;
        self.verbs.borrow_mut().push(OutlineVerb::MoveTo(x + p.X as f64, y + p.Y as f64));
    }
    fn AddLines(&self, points: *const Vector2, count: u32) {
        let (x, y) = self.origin;
        let points = unsafe { std::slice::from_raw_parts(points, count as usize) };
        self.verbs.borrow_mut().extend(points.iter().map(|p| OutlineVerb::LineTo(x + p.X as f64, y + p.Y as f64)));
    }
    fn AddBeziers(&self, beziers: *const D2D1_BEZIER_SEGMENT, count: u32) {
        let (x, y) = self.origin;
        let beziers = unsafe { std::slice::from_raw_parts(beziers, count as usize) };
        self.verbs.borrow_mut().extend(beziers.iter().map(|b| {
            OutlineVerb::CubicTo(
                x + b.point1.X as f64,
                y + b.point1.Y as f64,
                x + b.point2.X as f64,
                y + b.point2.Y as f64,
                x + b.point3.X as f64,
                y + b.point3.Y as f64,
            )
        }));
    }
    fn EndFigure(&self, _: D2D1_FIGURE_END) {
        self.verbs.borrow_mut().push(OutlineVerb::Close);
    }
    fn Close(&self) -> Result<()> {
        Ok(())
    }
}

fn ordered_pieces(p: &DwParagraph) -> Vec<(u8, (&Item, Range<usize>))> {
    let base = crate::bidi::base_level(p.rtl);
    let l1_start = crate::bidi::trailing_l1_start(&p.text, 0..p.text.len());
    let mut pieces: Vec<(u8, (&Item, Range<usize>))> = Vec::new();
    for item in &p.items {
        let (first, second) = crate::bidi::split_for_l1(item.range.clone(), item.level, l1_start, base);
        for (r, lvl) in [first, second].into_iter().flatten() {
            let g = item.glyph_range(r);
            if !g.is_empty() {
                pieces.push((lvl, (item, g)));
            }
        }
    }
    crate::bidi::reorder_levels(&mut pieces);
    pieces
}

pub(crate) fn outline(p: &DwParagraph) -> Option<Vec<OutlineVerb>> {
    let pieces = ordered_pieces(p);
    let mut out = Vec::new();
    let mut x = 0.0f64;
    for (_, (item, g)) in pieces {
        let width: f64 = item.advances[g.clone()].iter().map(|&a| a as f64).sum();
        // Use the shaping level (`item.level`) so glyph placement matches `GetGlyphPlacements`.
        let rtl = item.level & 1 == 1;
        let start = if rtl { x + width } else { x };
        let sink = windows_core::ComObject::new(Sink { verbs: RefCell::new(Vec::new()), origin: (start, 0.0) });
        let face = item.font.draw_face(item.style.font_synthesis_weight, item.style.font_synthesis_style);
        unsafe {
            face.GetGlyphRunOutline(
                item.size,
                item.glyphs[g.clone()].as_ptr(),
                Some(item.advances[g.clone()].as_ptr()),
                Some(item.offsets[g.clone()].as_ptr()),
                g.len() as u32,
                false,
                rtl,
                &sink.to_interface::<ID2D1SimplifiedGeometrySink>(),
            )
            .ok()?;
        }
        out.extend(sink.verbs.take());
        x += width;
    }
    Some(out)
}

/// [`crate::mask::coverage`] for each run of the paragraph laid on one line from `origin`
/// (device px), runs in visual order as [`outline`] places them. `part`: only the glyphs of this UTF-16 range.
pub(crate) fn masks(
    factory: &windows::Win32::Graphics::DirectWrite::IDWriteFactory4,
    p: &DwParagraph,
    part: Option<Range<usize>>,
    origin: (f64, f64),
    scale: f64,
    color: [f64; 4],
) -> Option<Vec<bake_text::GlyphMask>> {
    use windows::Win32::Graphics::DirectWrite::DWRITE_GLYPH_RUN;
    let pieces = ordered_pieces(p);
    let c = D2D1_COLOR_F { r: color[0] as f32, g: color[1] as f32, b: color[2] as f32, a: color[3] as f32 };
    let mut out = Vec::new();
    let mut x = 0.0f64;
    for (_, (item, g)) in pieces {
        let width: f64 = item.advances[g.clone()].iter().map(|&a| a as f64).sum();
        // Use the shaping level (`item.level`) so glyph placement matches `GetGlyphPlacements`.
        let rtl = item.level & 1 == 1;
        let mut start = if rtl { x + width } else { x };
        x += width;
        let mut own = g.clone();
        if let Some(part) = &part {
            let asked = item.glyph_range(part.clone());
            own = asked.start.max(g.start)..asked.end.min(g.end);
            if own.is_empty() {
                continue;
            }
            let before: f64 = item.advances[g.start..own.start].iter().map(|&a| a as f64).sum();
            start += if rtl { -before } else { before };
        }
        let g = own;
        let run = DWRITE_GLYPH_RUN {
            // Borrowed without AddRef: the run does not outlive `item.font`.
            fontFace: unsafe { std::mem::transmute_copy(item.font.draw_face(item.style.font_synthesis_weight, item.style.font_synthesis_style)) },
            fontEmSize: item.size,
            glyphCount: g.len() as u32,
            glyphIndices: item.glyphs[g.clone()].as_ptr(),
            glyphAdvances: item.advances[g.clone()].as_ptr(),
            glyphOffsets: item.offsets[g.clone()].as_ptr(),
            isSideways: false.into(),
            bidiLevel: item.level as u32,
        };
        let at = ((origin.0 + start * scale) as f32, origin.1 as f32);
        out.push(crate::mask::coverage(factory, &run, at, scale as f32, c)?);
    }
    Some(out)
}
