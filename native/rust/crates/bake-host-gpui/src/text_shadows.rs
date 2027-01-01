//! The pictures of CSS `text-shadow`, kept by their content as text lines are: a shadow is drawn
//! again only when its text, its values or the scale change.

use std::collections::HashMap;
use std::sync::Arc;

use bake_css::CssShadow;
use gpui::RenderImage;
use smallvec::SmallVec;

use crate::pictures::{Picture, Pictures};

/// What casts the shadow.
#[derive(PartialEq, Eq, Hash)]
pub(crate) enum ShadowedText {
    Line(crate::fonts::FontLineKey),
    #[cfg(target_os = "macos")]
    Glyphs {
        /// Font, glyph, device pixels right of the first glyph, and quarters of a pixel.
        glyphs: Vec<(gpui::FontId, gpui::GlyphId, i32, u8)>,
        font_size_bits: u32,
        smoothing: bake_css::CssFontSmoothing,
    },
}

/// The coverage of the text in device pixels.
pub(crate) struct TextMask {
    pub alpha: Vec<u8>,
    pub size: [u32; 2],
    /// From the start of the baseline to the mask, in the unit of the caller.
    pub offset: [f32; 2],
}

pub(crate) struct TextShadow {
    pub image: Arc<RenderImage>,
    /// Device pixels.
    pub size: [u32; 2],
    /// The offset of the mask it was made from.
    pub mask_offset: [f32; 2],
    /// From the mask to the picture, in device pixels.
    pub offset: [i32; 2],
}

struct Kept {
    picture: Picture,
    size: [u32; 2],
    mask_offset: [f32; 2],
    offset: [i32; 2],
}

#[derive(PartialEq, Eq, Hash)]
struct Key {
    text: ShadowedText,
    shadows: SmallVec<[[u64; 7]; 1]>,
    scale_bits: u32,
}

pub(crate) struct TextShadows {
    kept: HashMap<Key, Option<Kept>>,
    pictures: Pictures,
}

fn bits(shadow: &CssShadow) -> [u64; 7] {
    let CssShadow {
        x, y, blur, color, ..
    } = *shadow;
    [x, y, blur, color.r, color.g, color.b, color.a].map(f64::to_bits)
}

impl TextShadows {
    pub fn new(pictures: Pictures) -> Self {
        Self {
            kept: HashMap::new(),
            pictures,
        }
    }

    pub fn forget_unused(&mut self) {
        self.kept.retain(|_, kept| {
            kept.as_ref()
                .is_some_and(|k| k.picture.shown_in_last_frame())
        });
    }

    pub fn get(
        &mut self,
        text: ShadowedText,
        shadows: impl Iterator<Item = CssShadow> + Clone,
        scale: f32,
        mask: impl FnOnce() -> Option<TextMask>,
    ) -> Option<TextShadow> {
        let key = Key {
            text,
            shadows: shadows.clone().map(|shadow| bits(&shadow)).collect(),
            scale_bits: scale.to_bits(),
        };
        let kept = self
            .kept
            .entry(key)
            .or_insert_with(|| {
                let TextMask {
                    alpha,
                    size,
                    offset,
                } = mask()?;
                let shadows: SmallVec<[CssShadow; 1]> = shadows.collect();
                let (pixels, x, y) =
                    crate::effects::raster_text_shadows(&alpha, size[0], size[1], &shadows, scale)?;
                Some(Kept {
                    size: [pixels.width(), pixels.height()],
                    picture: self.pictures.make(pixels),
                    mask_offset: offset,
                    offset: [x, y],
                })
            })
            .as_mut()?;
        Some(TextShadow {
            image: kept.picture.show(),
            size: kept.size,
            mask_offset: kept.mask_offset,
            offset: kept.offset,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(text: &str) -> ShadowedText {
        ShadowedText::Line(crate::fonts::FontLineKey {
            text: text.to_owned(),
            has_ell: false,
            families: Vec::new(),
            font_size_bits: 14.0f32.to_bits(),
            weight: 400,
            italic: false,
            font_synthesis_weight: true,
            font_synthesis_style: true,
            argb: 0xFFFF_FFFF,
            mask_argb: 0xFF00_0000,
            smoothing: 0,
            scale_bits: 1.0f32.to_bits(),
            quarter_x: 0,
            letter_spacing_bits: 0,
            rtl: false,
            font_variant_numeric: 0,
        })
    }

    #[test]
    fn a_shadow_is_drawn_again_only_when_something_of_it_changes() {
        let red = CssShadow {
            x: 2.0,
            y: 3.0,
            blur: 4.0,
            spread: 0.0,
            color: bake_css::Rgba {
                r: 1.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
            inset: false,
        };
        let mut faint = red;
        faint.color.a = 0.5;
        let cases = [
            ("a", red, 1.0),
            ("b", red, 1.0),
            ("a", CssShadow { x: 1.0, ..red }, 1.0),
            ("a", CssShadow { y: 1.0, ..red }, 1.0),
            ("a", CssShadow { blur: 1.0, ..red }, 1.0),
            ("a", faint, 1.0),
            ("a", red, 2.0),
        ];
        let pictures = Pictures::default();
        let mut shadows = TextShadows::new(pictures.clone());
        let mut drawn = 0;
        for _ in 0..3 {
            shadows.forget_unused();
            pictures.next_frame(|_| panic!("the last frame showed all of them"));
            for (text, shadow, scale) in &cases {
                let shadow = shadows.get(line(text), std::iter::once(*shadow), *scale, || {
                    drawn += 1;
                    Some(TextMask {
                        alpha: vec![255; 4],
                        size: [2, 2],
                        offset: [0.0, 0.0],
                    })
                });
                assert!(shadow.is_some());
            }
            assert_eq!(drawn, cases.len());
        }
        shadows.forget_unused();
        pictures.next_frame(|_| panic!("the last frame showed all of them"));
        shadows.forget_unused();
        let mut gone = 0;
        pictures.next_frame(|_| gone += 1);
        assert_eq!((gone, pictures.live()), (cases.len(), 0));
    }
}
