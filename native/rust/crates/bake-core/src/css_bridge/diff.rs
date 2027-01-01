//! Pure diff helpers comparing a node's previous and next `bake-css` `ComputedStyle`.

use std::sync::Arc;

use bake_css::{ComputedStyle as CssComputed, CssBorderCollapse, CssCaptionSide, CssFontSmoothing};
use bake_host::FONT_SYNTHESIS_ALL;

use crate::text_extras::font_synthesis_bits;

/// Summary of `bake-css` fields not mirrored in `StyleComputed` that changed between commits.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CssDiff {
    pub custom_props: bool,
    pub grid: bool,
    pub visual: bool,
    pub font_family: bool,
    pub font_synthesis: bool,
    pub font_size_share: bool,
    pub svg: bool,
    pub other_inherited: bool,
    /// The descendants ask another container.
    pub container: bool,
}

impl CssDiff {
    /// True when any inherited CSS property tracked here changed and descendants must restyle.
    #[inline]
    pub(crate) fn propagates_to_children(self) -> bool {
        self.custom_props || self.font_family || self.font_synthesis || self.font_size_share || self.svg || self.other_inherited || self.container
    }
}

/// Compare two `ComputedStyle` snapshots using O(1) `Arc::ptr_eq` fast paths where possible.
#[inline]
pub(crate) fn diff_css_computed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> CssDiff {
    CssDiff {
        custom_props: custom_props_changed(prev, next),
        grid: css_grid_changed(prev, next),
        visual: css_visual_changed(prev, next) || css_clip_changed(prev, next),
        font_family: css_font_family_changed(prev, next),
        font_synthesis: css_font_synthesis_changed(prev, next),
        font_size_share: css_font_size_share_changed(prev, next),
        svg: css_svg_changed(prev, next),
        other_inherited: css_other_inherited_changed(prev, next),
        container: css_container_changed(prev, next),
    }
}

/// Whether a node became a query container, stopped to be one, or has another type or name.
fn css_container_changed(prev: Option<&CssComputed>, next: Option<&CssComputed>) -> bool {
    use bake_css::CssContainerType::Normal;
    let of = |css: Option<&CssComputed>| css.map_or(Normal, |css| css.c1.container_type);
    let names = |css: Option<&CssComputed>| css.map(|css| css.c1.container_name.clone());
    of(prev) != of(next) || (of(next) != Normal && names(prev) != names(next))
}

/// Whether a node's inherited CSS custom properties (`--*`) changed between commits.
/// Uses `Arc::ptr_eq` as an O(1) fast path so unchanged subtrees avoid map comparisons.
#[inline]
pub(crate) fn custom_props_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    match (prev, next) {
        (Some(a), Some(b)) => {
            !Arc::ptr_eq(&a.custom_properties, &b.custom_properties)
                && a.custom_properties != b.custom_properties
        }
        (None, Some(b)) => !b.custom_properties.is_empty(),
        (Some(a), None) => !a.custom_properties.is_empty(),
        (None, None) => false,
    }
}

/// Whether `clip` came or went on an axis. `StyleComputed` has one number for `clip` and `hidden`. The boxes of the layout are
/// the same with both, and only `hidden` has a scroll range, so the node is visited again for it, see `clip_moves`.
fn css_clip_changed(prev: Option<&CssComputed>, next: Option<&CssComputed>) -> bool {
    use bake_css::CssOverflow::Clip;
    let clipped = |css: Option<&CssComputed>| css.map_or((false, false), |css| (css.overflow_x == Clip, css.overflow_y == Clip));
    clipped(prev) != clipped(next)
}

/// Whether CSS grid tracks, placement, or percentage/math gaps changed (not mirrored in `StyleComputed`).
#[inline]
pub(crate) fn css_grid_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    match (prev, next) {
        (Some(a), Some(b)) => a.grid != b.grid || a.row_gap != b.row_gap || a.column_gap != b.column_gap,
        (None, Some(x)) | (Some(x), None) => {
            !x.grid.grid_template_columns.is_empty()
                || !x.grid.grid_template_rows.is_empty()
                || x.row_gap != bake_css::Length::Px(0.0)
                || x.column_gap != bake_css::Length::Px(0.0)
        }
        (None, None) => false,
    }
}

/// Whether CSS visual-only rare groups (`bg` / `fx`) stored on `ComputedStyle` changed.
#[inline]
pub(crate) fn css_visual_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    match (prev, next) {
        (Some(a), Some(b)) => a.bg != b.bg || a.fx != b.fx,
        (None, Some(b)) => b.bg != Default::default() || b.fx != Default::default(),
        (Some(a), None) => a.bg != Default::default() || a.fx != Default::default(),
        (None, None) => false,
    }
}

/// Whether inherited `font-family` (stored only on `ComputedStyle`) changed. A node without a style has no family, and
/// the host gets that as another one than the initial `Times`.
/// Uses `Arc::ptr_eq` as an O(1) fast path so unchanged subtrees avoid slice comparisons.
#[inline]
pub(crate) fn css_font_family_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    match (prev, next) {
        (Some(a), Some(b)) => {
            !Arc::ptr_eq(&a.font_family, &b.font_family) && a.font_family != b.font_family
        }
        (None, Some(x)) | (Some(x), None) => !x.font_family.is_empty(),
        (None, None) => false,
    }
}

/// Whether inherited `font-synthesis` (stored only on `ComputedStyle`) changed. It changes no width.
#[inline]
pub(crate) fn css_font_synthesis_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    let bits = |style: Option<&CssComputed>| style.map_or(FONT_SYNTHESIS_ALL, font_synthesis_bits);
    bits(prev) != bits(next)
}

/// Whether the share of `medium` that the children count from changed. The size in px can stay the same.
#[inline]
pub(crate) fn css_font_size_share_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    let share = |style: Option<&CssComputed>| style.map_or(Some(1.0), |s| s.font_size_keyword_factor);
    share(prev) != share(next)
}

/// Whether inherited SVG paint properties (`fill`, `stroke`, opacities, `stroke-width`) changed.
#[inline]
pub(crate) fn css_svg_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    match (prev, next) {
        (Some(a), Some(b)) => a.svg != b.svg,
        (None, Some(b)) => b.svg != Default::default(),
        (Some(a), None) => a.svg != Default::default(),
        (None, None) => false,
    }
}

/// Whether an inherited property changed that neither `InheritedStyle` nor another function here has.
#[inline]
pub(crate) fn css_other_inherited_changed(
    prev: Option<&CssComputed>,
    next: Option<&CssComputed>,
) -> bool {
    match (prev, next) {
        (Some(a), Some(b)) => {
            !std::ptr::eq(a, b)
                && (a.color_scheme != b.color_scheme
                    || a.font_smoothing != b.font_smoothing
                    || a.list_style_type != b.list_style_type
                    || a.fx.accent_color != b.fx.accent_color
                    || a.fx.text_shadow != b.fx.text_shadow
                    || a.c1.border_collapse != b.c1.border_collapse
                    || a.c1.caption_side != b.c1.caption_side)
        }
        // The colour scheme of a new style is the page's, whose change restyles every element.
        (None, Some(x)) | (Some(x), None) => {
            x.font_smoothing != CssFontSmoothing::Auto
                || x.list_style_type != "disc"
                || x.fx.accent_color.is_some()
                || !x.fx.text_shadow.is_empty()
                || x.c1.border_collapse != CssBorderCollapse::Separate
                || x.c1.caption_side != CssCaptionSide::Top
        }
        (None, None) => false,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Arc;

    use bake_css::{ComputedStyle, Rgba};

    use super::{
        css_font_family_changed, css_font_size_share_changed, css_font_synthesis_changed, css_grid_changed, css_other_inherited_changed,
        css_svg_changed, css_visual_changed, custom_props_changed,
    };

    fn with_custom(entries: &[(&str, &str)]) -> ComputedStyle {
        let mut s = ComputedStyle::default();
        let map: HashMap<String, String> = entries
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        s.custom_properties = Arc::new(map);
        s
    }

    #[test]
    fn custom_props_changed_handles_shared_arc_equal_values_and_transitions() {
        let empty = ComputedStyle::default();
        assert!(!custom_props_changed(None, None));
        assert!(!custom_props_changed(None, Some(&empty)));
        assert!(!custom_props_changed(Some(&empty), None));

        let a = with_custom(&[("--bg", "#ff0000")]);
        let a_shared = a.clone();
        assert!(Arc::ptr_eq(&a.custom_properties, &a_shared.custom_properties));
        assert!(!custom_props_changed(Some(&a), Some(&a_shared)));

        let a_equal_distinct_arc = with_custom(&[("--bg", "#ff0000")]);
        assert!(!Arc::ptr_eq(
            &a.custom_properties,
            &a_equal_distinct_arc.custom_properties
        ));
        assert!(!custom_props_changed(Some(&a), Some(&a_equal_distinct_arc)));

        let b = with_custom(&[("--bg", "#0000ff")]);
        assert!(custom_props_changed(Some(&a), Some(&b)));
        assert!(custom_props_changed(None, Some(&a)));
        assert!(custom_props_changed(Some(&a), None));
    }

    #[test]
    fn grid_visual_and_font_family_diff_detect_only_real_changes() {
        let def = ComputedStyle::default();
        assert!(!css_grid_changed(None, Some(&def)));
        let mut gapped = ComputedStyle::default();
        gapped.row_gap = bake_css::Length::Percent(5.0);
        assert!(css_grid_changed(None, Some(&gapped)));
        assert!(css_grid_changed(Some(&def), Some(&gapped)));
        assert!(!css_grid_changed(Some(&gapped), Some(&gapped)));
        assert!(!css_visual_changed(None, Some(&def)));
        // Non-normalized Rare<T> equal to initial values must not false-positive.
        let mut non_normalized = ComputedStyle::default();
        let _ = non_normalized.fx.write();
        assert!(!non_normalized.fx.is_initial_ptr());
        assert!(!css_visual_changed(None, Some(&non_normalized)));
        assert!(!css_visual_changed(Some(&non_normalized), None));

        let mut accented = ComputedStyle::default();
        accented.fx.write().accent_color = Some(Rgba::from_u8(0.0, 128.0, 255.0, 1.0));
        assert!(css_visual_changed(Some(&def), Some(&accented)));
        assert!(css_visual_changed(None, Some(&accented)));
        assert!(!css_visual_changed(Some(&accented), Some(&accented)));

        let mut masked = ComputedStyle::default();
        masked.bg.write().mask.image = Some(r#"url("data:image/svg+xml,%3Csvg/%3E")"#.into());
        assert!(css_visual_changed(Some(&def), Some(&masked)));
        assert!(css_visual_changed(Some(&masked), Some(&def)));
        assert!(!css_visual_changed(Some(&masked), Some(&masked)));

        // font-family fast path & value equality
        assert!(!css_font_family_changed(None, None));
        assert!(css_font_family_changed(None, Some(&def)));
        assert!(css_font_family_changed(Some(&def), None));
        let mut mono = ComputedStyle::default();
        mono.font_family = Arc::new(vec!["monospace".to_owned()]);
        let mono_shared = mono.clone();
        assert!(Arc::ptr_eq(&mono.font_family, &mono_shared.font_family));
        assert!(!css_font_family_changed(Some(&mono), Some(&mono_shared)));
        let mut mono_equal = ComputedStyle::default();
        mono_equal.font_family = Arc::new(vec!["monospace".to_owned()]);
        assert!(!css_font_family_changed(Some(&mono), Some(&mono_equal)));
        assert!(css_font_family_changed(Some(&def), Some(&mono)));
        assert!(css_font_family_changed(None, Some(&mono)));
        assert!(css_font_family_changed(Some(&mono), None));

        // font-synthesis: each half by itself, and no style is the initial value
        assert!(!css_font_synthesis_changed(None, Some(&def)));
        assert!(!css_font_synthesis_changed(Some(&def), None));
        for (weight, style) in [(false, true), (true, false), (false, false)] {
            let mut other = ComputedStyle::default();
            other.font_synthesis_weight = weight;
            other.font_synthesis_style = style;
            assert!(css_font_synthesis_changed(Some(&def), Some(&other)), "{weight} {style}");
            assert!(css_font_synthesis_changed(Some(&other), None), "{weight} {style}");
            assert!(!css_font_synthesis_changed(Some(&other), Some(&other)), "{weight} {style}");
        }

        // the share of `medium`: no style has the whole of it
        assert!(!css_font_size_share_changed(None, Some(&def)));
        let mut absolute = ComputedStyle::default();
        absolute.font_size_keyword_factor = None;
        assert!(css_font_size_share_changed(Some(&def), Some(&absolute)));
        assert!(css_font_size_share_changed(Some(&absolute), None));
        assert!(!css_font_size_share_changed(Some(&absolute), Some(&absolute)));

        // the inherited properties without a function of their own
        assert!(!css_other_inherited_changed(None, Some(&def)));
        assert!(css_other_inherited_changed(Some(&def), Some(&accented)));
        assert!(css_other_inherited_changed(None, Some(&accented)));
        assert!(!css_other_inherited_changed(Some(&accented), Some(&accented.clone())));
        assert!(!css_other_inherited_changed(Some(&def), Some(&masked)));

        // inherited SVG paint properties (including non-normalized Rare<SvgStyle>)
        assert!(!css_svg_changed(None, None));
        assert!(!css_svg_changed(None, Some(&def)));
        assert!(!css_svg_changed(Some(&def), None));
        let mut non_norm_svg = ComputedStyle::default();
        let _ = non_norm_svg.svg.write();
        assert!(!non_norm_svg.svg.is_initial_ptr());
        assert!(!css_svg_changed(None, Some(&non_norm_svg)));
        assert!(!css_svg_changed(Some(&non_norm_svg), None));
        let mut filled = ComputedStyle::default();
        filled.svg.write().fill = Some(Rgba::from_u8(37.0, 99.0, 235.0, 1.0));
        assert!(css_svg_changed(Some(&def), Some(&filled)));
        assert!(css_svg_changed(None, Some(&filled)));
        assert!(css_svg_changed(Some(&filled), None));
        assert!(!css_svg_changed(Some(&filled), Some(&filled)));
    }
}
