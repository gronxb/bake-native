//! The `text-shadow` of a line that is painted glyph by glyph (macOS).
use std::cell::RefCell;
use std::rc::Rc;

use gpui::{Bounds, Corners, Pixels, ShapedLine, Window, point, px, size};

use super::{TextPaintParams, letter_spaced_glyph_x};
use crate::images::SvgImageCache;
use crate::mac_glyphs::device_place;
use crate::text_shadows::{ShadowedText, TextMask};

pub(super) fn paint_glyph_shadow(
    p: &TextPaintParams<'_>,
    text: &str,
    shaped: &ShapedLine,
    x: Pixels,
    baseline_y: f32,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
) {
    let scale = window.scale_factor();
    let own = p.part.map(|part| crate::joined_word::utf8_part(text, part));
    let own = own.as_ref();
    let placed = || {
        shaped.runs.iter().flat_map(move |run| {
            run.glyphs
                .iter()
                .filter(move |glyph| !glyph.is_emoji && own.is_none_or(|own| own.contains(&glyph.index)))
                .map(move |glyph| {
                    let glyph_x = letter_spaced_glyph_x(
                        text,
                        glyph.index,
                        f32::from(glyph.position.x),
                        p.letter_spacing,
                    );
                    (
                        run.font_id,
                        glyph.id,
                        point(x + px(glyph_x), px(baseline_y)),
                    )
                })
        })
    };
    let Some((_, _, first)) = placed().next() else {
        return;
    };
    let (origin_x, origin_y, _) = device_place(first, scale);
    let key = ShadowedText::Glyphs {
        glyphs: placed()
            .map(|(font, glyph, pos)| {
                let (x, _, quarter) = device_place(pos, scale);
                (font, glyph, x - origin_x, quarter)
            })
            .collect(),
        font_size_bits: f32::from(shaped.font_size).to_bits(),
        smoothing: p.smoothing,
    };
    let shadow = {
        let mut cache = svg_cache.borrow_mut();
        let SvgImageCache {
            glyphs,
            base_dir,
            text_shadows,
            ..
        } = &mut *cache;
        text_shadows.get(key, &p.rec.css_effects.text_shadow, scale, || {
            let masks: Vec<_> = placed()
                .filter_map(|(font, glyph, pos)| {
                    glyphs.glyph_alpha(
                        window,
                        base_dir.as_deref(),
                        pos,
                        font,
                        glyph,
                        shaped.font_size,
                        p.smoothing,
                    )
                })
                .collect();
            combine(&masks, origin_x, origin_y)
        })
    };
    let Some(shadow) = shadow else {
        return;
    };
    let at = |origin: i32, i: usize| {
        px((origin + shadow.mask_offset[i] as i32 + shadow.offset[i]) as f32 / scale)
    };
    let bounds = Bounds {
        origin: point(at(origin_x, 0), at(origin_y, 1)),
        size: size(
            px(shadow.size[0] as f32 / scale),
            px(shadow.size[1] as f32 / scale),
        ),
    };
    let _ = window.paint_image(bounds, Corners::all(px(0.0)), shadow.image, 0, false);
}

/// One mask of all glyphs, each given as `(left, top, width, height, alpha)` in device pixels. Where
/// two overlap, the stronger one counts.
fn combine(
    masks: &[(i32, i32, u32, u32, Vec<u8>)],
    origin_x: i32,
    origin_y: i32,
) -> Option<TextMask> {
    let left = masks.iter().map(|m| m.0).min()?;
    let top = masks.iter().map(|m| m.1).min()?;
    let right = masks.iter().map(|m| m.0 + m.2 as i32).max()?;
    let bottom = masks.iter().map(|m| m.1 + m.3 as i32).max()?;
    if right <= left || bottom <= top {
        return None;
    }
    let (w, h) = ((right - left) as u32, (bottom - top) as u32);
    let mut alpha = vec![0u8; (w as usize) * (h as usize)];
    for (x, y, gw, gh, glyph) in masks {
        for row in 0..*gh {
            for col in 0..*gw {
                let to =
                    &mut alpha[(((y - top) as u32 + row) * w + (x - left) as u32 + col) as usize];
                *to = (*to).max(glyph[(row * gw + col) as usize]);
            }
        }
    }
    Some(TextMask {
        alpha,
        size: [w, h],
        offset: [(left - origin_x) as f32, (top - origin_y) as f32],
    })
}

#[cfg(test)]
mod tests {
    use super::combine;

    #[test]
    fn glyphs_are_combined_where_they_stand_and_the_stronger_one_counts() {
        let masks = [
            (10, 5, 2, 1, vec![100, 200]),
            (11, 4, 2, 2, vec![1, 2, 150, 4]),
        ];
        let mask = combine(&masks, 8, 7).unwrap();
        assert_eq!(mask.size, [3, 2]);
        assert_eq!(mask.offset, [2.0, -3.0]);
        assert_eq!(mask.alpha, [0, 1, 2, 100, 200, 4]);
        assert!(combine(&[], 0, 0).is_none());
    }
}
