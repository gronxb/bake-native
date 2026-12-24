//! The border a box has once its stylesheet rules and its `style` prop are merged.
//!
//! CSS Backgrounds 3 §3.3: `border-style` starts as `none`, `border-width` as `medium`, and a side
//! whose style is `none` or `hidden` has a used width of 0 (`bake_css::used_border_width`).
//! Layout and paint read the used widths only.

use bake_css::{MEDIUM_LINE_WIDTH, used_border_width};

use crate::style_keys::StyleKey;

pub const SOLID: u8 = 0;
/// `none` and `hidden` (`bake_css::border_has_line`).
pub const NONE: u8 = 3;
const MEDIUM: f32 = MEDIUM_LINE_WIDTH as f32;

/// Top, right, bottom, left, as every array here.
const SIDE_WIDTHS: [StyleKey; 4] = [
    StyleKey::BorderTopWidth,
    StyleKey::BorderRightWidth,
    StyleKey::BorderBottomWidth,
    StyleKey::BorderLeftWidth,
];

/// What the stylesheets say of each side, before a style of `none` takes its width away.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CascadedBorder {
    pub widths: [f32; 4],
    pub styles: [u8; 4],
}

/// CSS initial values.
impl Default for CascadedBorder {
    fn default() -> Self {
        CascadedBorder { widths: [MEDIUM; 4], styles: [NONE; 4] }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct UsedBorder {
    pub widths: [f32; 4],
    /// The line style of the sides that have one. The build refuses a stylesheet with two.
    pub style: u8,
}

impl UsedBorder {
    pub fn is_some(&self) -> bool {
        self.widths.iter().any(|&w| w > 0.0)
    }
}

/// The used border. The `style` prop wins over the stylesheets, property by property; in it a
/// side's own width wins over `borderWidth`, and `borderStyle` is the style of all four sides.
pub fn used_border(
    cascaded: CascadedBorder,
    prop_style: Option<u8>,
    prop_width: impl Fn(StyleKey) -> Option<f32>,
) -> UsedBorder {
    let styles = prop_style.map_or(cascaded.styles, |s| [s; 4]);
    let every_side = prop_width(StyleKey::BorderWidth);
    let widths = std::array::from_fn(|i| {
        used_border_width(styles[i] != NONE, || {
            prop_width(SIDE_WIDTHS[i]).or(every_side).unwrap_or(cascaded.widths[i]).max(0.0)
        })
    });
    UsedBorder {
        widths,
        style: styles.into_iter().find(|&s| s != NONE).unwrap_or(SOLID),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DASHED: u8 = 1;

    fn used(cascaded: CascadedBorder, style: Option<u8>, widths: &[(StyleKey, f32)]) -> [f32; 4] {
        used_border(cascaded, style, |k| widths.iter().find(|(key, _)| *key == k).map(|(_, w)| *w)).widths
    }

    fn sheet(widths: [f32; 4], styles: [u8; 4]) -> CascadedBorder {
        CascadedBorder { widths, styles }
    }

    #[test]
    fn a_width_alone_is_no_border() {
        assert_eq!(used(CascadedBorder::default(), None, &[(StyleKey::BorderWidth, 4.0)]), [0.0; 4]);
        assert_eq!(used(sheet([4.0; 4], [NONE; 4]), None, &[]), [0.0; 4]);
    }

    #[test]
    fn a_style_alone_is_a_medium_border() {
        assert_eq!(used(CascadedBorder::default(), Some(SOLID), &[]), [3.0; 4]);
        assert_eq!(used(CascadedBorder::default(), Some(SOLID), &[(StyleKey::BorderTopWidth, 1.0)]), [1.0, 3.0, 3.0, 3.0]);
    }

    #[test]
    fn width_and_style_may_come_from_different_places() {
        let four = [(StyleKey::BorderWidth, 4.0)];
        assert_eq!(used(sheet([MEDIUM; 4], [SOLID, NONE, NONE, NONE]), None, &four), [4.0, 0.0, 0.0, 0.0]);
        assert_eq!(used(sheet([1.0, 2.0, 3.0, 4.0], [NONE; 4]), Some(SOLID), &[]), [1.0, 2.0, 3.0, 4.0]);
        assert_eq!(used(sheet([4.0; 4], [SOLID; 4]), Some(NONE), &[]), [0.0; 4]);
    }

    #[test]
    fn a_side_wins_over_every_side() {
        let widths = [(StyleKey::BorderLeftWidth, 0.0), (StyleKey::BorderWidth, 2.0)];
        assert_eq!(used(sheet([5.0; 4], [SOLID; 4]), None, &widths), [2.0, 2.0, 2.0, 0.0]);
    }

    #[test]
    fn the_line_style_is_that_of_a_side_that_has_one() {
        let style = |styles| used_border(sheet([1.0; 4], styles), None, |_| None).style;
        assert_eq!(style([NONE, DASHED, NONE, DASHED]), DASHED);
        assert_eq!(style([NONE; 4]), SOLID);
    }
}
