//! The colors that a text is painted with inside a parent with `opacity`, and how strong macOS draws the edges of its letters.

use bake_css::CssFontSmoothing;

use crate::scene::{PaintRecord, blend_rgb};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct TextColors {
    /// The color of the pixels.
    pub paint: u32,
    /// The color that decides how strong the edges are. Its alpha does not count.
    pub ink: u32,
    pub opacity: f32,
}

impl PaintRecord {
    /// The colors of a text of this record. Over a background that fades with the text, the color is mixed with what
    /// is behind the group: alpha alone would let that background show through the letters.
    pub(crate) fn text_colors(&self, argb: u32) -> TextColors {
        let own_background = self.bg_argb >> 24 != 0;
        match self.opacity_group {
            Some(group) if self.opacity_group_has_ancestor_bg || own_background => {
                let mixed = blend_rgb(argb, group.backdrop_argb, group.group_opacity.clamp(0.0, 1.0));
                let paint = (argb & 0xFF00_0000) | mixed;
                TextColors { paint, ink: paint, opacity: group.inner_opacity }
            }
            _ => TextColors { paint: argb, ink: argb, opacity: self.opacity },
        }
    }
}

/// A CoreText mask without color loses the darkening that smoothed type gets from its color. This adds it: the lighter
/// the ink, the closer an edge comes to two passes, `1 - (1 - t)²`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) struct EdgeStrength(f32);

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl EdgeStrength {
    pub(crate) fn new(ink: u32, smoothing: CssFontSmoothing) -> Self {
        if !matches!(smoothing, CssFontSmoothing::Auto | CssFontSmoothing::SubpixelAntialiased) {
            return Self(0.0);
        }
        let [_, r, g, b] = ink.to_be_bytes().map(f32::from);
        let lightness = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0;
        Self(lightness * lightness)
    }

    pub(crate) fn coverage(&self, coverage: u8) -> u8 {
        let t = f32::from(coverage) / 255.0;
        ((t + self.0 * t * (1.0 - t)) * 255.0).round() as u8
    }
}

#[cfg(test)]
#[path = "text_ink_tests.rs"]
mod tests;
