//! Inline-style and motion-color inheritance overrides for the `bake-css` cascade.

use bake_css::{
    ComputedStyle as CssComputed, CssDirection, CssDisplay, CssPosition, CssTextAlign, inherited_keyword_factor,
};

use super::convert::{argb_to_rgba, rgba_to_argb};
use crate::line_height::inherited_css_line_height_from_inline;
use crate::node::Node;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::{InheritedStyle, StyleComputed, StyleSpecified};
use crate::style_keys::{StyleKey, UNIT_AUTO};
use crate::tags::{DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX};

/// The cascade parent `node`'s children inherit from: its stylesheet style with its own inline
/// `style` on top for the inherited text properties and propagating text decorations. Inline style
/// is part of the cascade (CSS Cascade 4 §6.1), so a child inherits a parent's inline `font-weight`
/// or `text-decoration` as it inherits a class's; on native every RN style is inline. None when
/// the inline style sets none of them. An element without `parent_css` inherits from `root_css`.
pub(crate) fn inherit_inline_style(
    css: &CssComputed,
    inline: &StyleSpecified,
    inherited: &InheritedStyle,
    parent_css: Option<&CssComputed>,
    root_css: Option<&CssComputed>,
) -> Option<CssComputed> {
    let mut out: Option<CssComputed> = None;
    for entry in &inline.entries {
        let Some(key) = StyleKey::from_u16(entry.key) else {
            continue;
        };
        if !matches!(
            key,
            StyleKey::Direction
                | StyleKey::Color
                | StyleKey::FontSize
                | StyleKey::FontWeight
                | StyleKey::FontStyle
                | StyleKey::LetterSpacing
                | StyleKey::LineHeight
                | StyleKey::TextAlign
                | StyleKey::TextDecoration
        ) {
            continue;
        }
        let o = out.get_or_insert_with(|| css.clone());
        match key {
            StyleKey::Direction => {
                o.direction = if inherited.direction == 1 {
                    CssDirection::Rtl
                } else {
                    CssDirection::Ltr
                };
            }
            StyleKey::Color => o.color = argb_to_rgba(inherited.color),
            // The cascade has decided the size and its share already.
            StyleKey::FontSize if css.has_inline_font_size => {}
            StyleKey::FontSize => {
                if let Some(relative) = inline.relative_font_size() {
                    o.font_size = f64::from(inherited.font_size);
                    // Where this is left, the cascade computes a child's size from `medium` again.
                    let parent = parent_css.or(root_css).and_then(|p| p.font_size_keyword_factor);
                    o.font_size_keyword_factor = inherited_keyword_factor(parent, relative);
                }
            }
            StyleKey::FontWeight => o.font_weight = i64::from(inherited.font_weight),
            StyleKey::FontStyle => o.italic = inherited.font_style == 1,
            StyleKey::LetterSpacing => o.letter_spacing = f64::from(inherited.letter_spacing),
            StyleKey::LineHeight => {
                if let Some(lh) = inherited_css_line_height_from_inline(*entry, inherited.line_height) {
                    o.line_height = lh;
                }
            }
            StyleKey::TextAlign => {
                o.text_align = match inherited.text_align {
                    0 => CssTextAlign::Start,
                    1 => CssTextAlign::Center,
                    2 => CssTextAlign::End,
                    3 => CssTextAlign::Justify,
                    _ => CssTextAlign::Start,
                };
            }
            StyleKey::TextDecoration => {
                let mask = entry.value as u8;
                o.text_decoration_underline = (mask & 1) != 0;
                o.text_decoration_line_through = (mask & 2) != 0;
                o.text_decoration_overline = (mask & 4) != 0;
                let atomic = match inline.get(StyleKey::Display).map(|e| e.value as u8) {
                    Some(DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX) => true,
                    Some(_) => false,
                    None => matches!(
                        o.display,
                        CssDisplay::InlineBlock | CssDisplay::InlineFlex | CssDisplay::InlineGrid
                    ),
                } || match inline.get(StyleKey::Position).map(|e| e.value as u8) {
                    Some(POSITION_ABSOLUTE | POSITION_FIXED) => true,
                    Some(_) => false,
                    None => matches!(o.position, CssPosition::Absolute | CssPosition::Fixed),
                };
                let inherit_decorations = parent_css.is_some() && !atomic;
                o.underline_in_effect = o.text_decoration_underline
                    || (inherit_decorations && parent_css.is_some_and(|p| p.underline_in_effect));
                o.line_through_in_effect = o.text_decoration_line_through
                    || (inherit_decorations && parent_css.is_some_and(|p| p.line_through_in_effect));
            }
            _ => {}
        }
    }
    out
}

/// Clones `css` with `color` synced to `color_argb` when a motion transition or animation
/// overrode `computed.inherited.color` on a CSS-styled element, so descendant SVGs (`currentColor`)
/// and nested CSS elements inherit the interpolated color instead of the un-transitioned CSS target.
pub(crate) fn inherit_motion_color(css: &CssComputed, color_argb: u32) -> Option<CssComputed> {
    if rgba_to_argb(css.color) == color_argb {
        return None;
    }
    let mut out = css.clone();
    out.color = argb_to_rgba(color_argb);
    Some(out)
}

fn contains_currentcolor(raw: &str) -> bool {
    raw.as_bytes()
        .windows(12)
        .any(|w| w.eq_ignore_ascii_case(b"currentcolor"))
}

fn is_default_border_color_decl(raw: &str) -> bool {
    let t = raw.trim();
    t.eq_ignore_ascii_case("initial") || t.eq_ignore_ascii_case("unset")
}

fn is_inline_current_color_entry(inline: &StyleSpecified, key: StyleKey) -> bool {
    inline.get(key).is_some_and(|e| e.unit == UNIT_AUTO)
}

fn is_inline_fixed_color(inline: &StyleSpecified, key: StyleKey) -> bool {
    inline.get(key).is_some_and(|e| e.unit != UNIT_AUTO)
}

/// True when `node` has any inline or CSS color property whose resolved value tracks `color`
/// (`currentColor`), so changing `StyleKey::Color` on `node` must run full style resolution
/// or repaint visuals instead of a text-color-only fast path.
pub(crate) fn node_uses_current_color(node: &Node) -> bool {
    let inline_uses = node.style.entries.iter().any(|e| {
        e.unit == UNIT_AUTO
            && matches!(
                StyleKey::from_u16(e.key),
                Some(
                    StyleKey::BackgroundColor
                        | StyleKey::BorderColor
                        | StyleKey::BorderTopColor
                        | StyleKey::BorderRightColor
                        | StyleKey::BorderBottomColor
                        | StyleKey::BorderLeftColor
                        | StyleKey::OutlineColor
                        | StyleKey::ShadowColor
                        | StyleKey::LineColor
                )
            )
    });
    if inline_uses {
        return true;
    }
    if let Some(css) = node.css_computed.as_deref() {
        if !is_inline_fixed_color(&node.style, StyleKey::BackgroundColor)
            && css
                .declared
                .get("background-color")
                .is_some_and(|v| contains_currentcolor(v))
        {
            return true;
        }
        if !is_inline_fixed_color(&node.style, StyleKey::OutlineColor)
            && ((css.used_outline_width() > 0.0 && css.fx.outline_color.is_none())
                || css
                    .declared
                    .get("outline-color")
                    .is_some_and(|v| contains_currentcolor(v)))
        {
            return true;
        }
        let inline_border_fixed = is_inline_fixed_color(&node.style, StyleKey::BorderColor);
        for (prop, side_key, bw) in [
            (
                "border-top-color",
                StyleKey::BorderTopColor,
                node.computed.border_width_top.max(css.border_width.top as f32),
            ),
            (
                "border-right-color",
                StyleKey::BorderRightColor,
                node.computed.border_width_right.max(css.border_width.right as f32),
            ),
            (
                "border-bottom-color",
                StyleKey::BorderBottomColor,
                node.computed.border_width_bottom.max(css.border_width.bottom as f32),
            ),
            (
                "border-left-color",
                StyleKey::BorderLeftColor,
                node.computed.border_width_left.max(css.border_width.left as f32),
            ),
        ] {
            let side_fixed = is_inline_fixed_color(&node.style, side_key)
                || (inline_border_fixed && node.style.get(side_key).is_none());
            if side_fixed {
                continue;
            }
            match css.declared.get(prop) {
                Some(v) if contains_currentcolor(v) => return true,
                Some(v) if bw > 0.0 && is_default_border_color_decl(v) => return true,
                None if bw > 0.0 => return true,
                _ => {}
            }
        }
    }
    false
}

/// Re-resolve inline `UNIT_AUTO` (`currentColor`) entries on `computed` against `current_color`
/// (e.g. when frame-0 `@keyframes` overrides `inherited.color`).
pub(crate) fn apply_inline_current_color(
    computed: &mut StyleComputed,
    inline: &StyleSpecified,
    current_color: u32,
) {
    if is_inline_current_color_entry(inline, StyleKey::BackgroundColor) {
        computed.background_color = current_color;
    }
    let border_all_cc = is_inline_current_color_entry(inline, StyleKey::BorderColor);
    for (side_key, dst) in [
        (StyleKey::BorderTopColor, &mut computed.border_color_top),
        (StyleKey::BorderRightColor, &mut computed.border_color_right),
        (StyleKey::BorderBottomColor, &mut computed.border_color_bottom),
        (StyleKey::BorderLeftColor, &mut computed.border_color_left),
    ] {
        if is_inline_current_color_entry(inline, side_key)
            || (border_all_cc && inline.get(side_key).is_none())
        {
            *dst = current_color;
        }
    }
    if is_inline_current_color_entry(inline, StyleKey::OutlineColor) {
        computed.outline_color = current_color;
    }
    if is_inline_current_color_entry(inline, StyleKey::ShadowColor) {
        computed.shadow.color_argb = current_color;
    }
    if is_inline_current_color_entry(inline, StyleKey::LineColor) {
        computed.line_color = current_color;
    }
}

/// When inline `StyleKey::Color` overrides `css.color`, re-resolve CSS stylesheet/attr color
/// properties that depend on `currentColor` and were not themselves overridden inline.
pub(crate) fn re_resolve_css_current_color(
    out: &mut StyleComputed,
    css: &CssComputed,
    inline: &StyleSpecified,
) {
    let current_argb = out.inherited.color;
    let current_rgba = argb_to_rgba(current_argb);
    if inline.get(StyleKey::BackgroundColor).is_none() {
        if let Some(raw) = css.declared.get("background-color") {
            if contains_currentcolor(raw) {
                if let Some(rgba) =
                    bake_css::parse_color_with_current(raw, current_rgba, css.color_scheme)
                {
                    out.background_color = rgba_to_argb(rgba);
                }
            }
        }
    }
    if !out.border_is_ring && inline.get(StyleKey::BorderColor).is_none() {
        for (prop, side_key, dst) in [
            ("border-top-color", StyleKey::BorderTopColor, &mut out.border_color_top),
            ("border-right-color", StyleKey::BorderRightColor, &mut out.border_color_right),
            ("border-bottom-color", StyleKey::BorderBottomColor, &mut out.border_color_bottom),
            ("border-left-color", StyleKey::BorderLeftColor, &mut out.border_color_left),
        ] {
            if inline.get(side_key).is_some() {
                continue;
            }
            match css.declared.get(prop) {
                None => *dst = current_argb,
                Some(raw) if is_default_border_color_decl(raw) => *dst = current_argb,
                Some(raw) if contains_currentcolor(raw) => {
                    if let Some(rgba) =
                        bake_css::parse_color_with_current(raw, current_rgba, css.color_scheme)
                    {
                        *dst = rgba_to_argb(rgba);
                    }
                }
                Some(_) => {}
            }
        }
    }
    if inline.get(StyleKey::OutlineColor).is_none() {
        if let Some(raw) = css.declared.get("outline-color") {
            if contains_currentcolor(raw) && !raw.trim().eq_ignore_ascii_case("currentcolor") {
                if let Some(rgba) =
                    bake_css::parse_color_with_current(raw, current_rgba, css.color_scheme)
                {
                    out.outline_color = rgba_to_argb(rgba);
                }
            }
        }
    }
}

/// Re-resolve both inline and CSS `currentColor` properties on `computed` against
/// `computed.inherited.color` (used on frame-0 `@keyframes` initial color and motion ticks).
pub(crate) fn re_resolve_node_current_color(
    computed: &mut StyleComputed,
    style: &StyleSpecified,
    css: Option<&CssComputed>,
) {
    apply_inline_current_color(computed, style, computed.inherited.color);
    if let Some(css) = css {
        re_resolve_css_current_color(computed, css, style);
    }
}

/// Re-resolve `currentColor` properties on `node` after a live `color` transition tick,
/// `@keyframes` sample, or non-`forwards` restore, returning the dirty bits (`DIRTY_VISUAL`,
/// `DIRTY_CUSTOM`) needed so hosts repaint updated backgrounds, borders, outlines, and charts.
pub(crate) fn sync_current_color_on_color_change(node: &mut Node) -> u16 {
    if !node_uses_current_color(node) {
        return 0;
    }
    re_resolve_node_current_color(
        &mut node.computed,
        &node.style,
        node.css_computed.as_deref(),
    );
    let mut dirty = crate::node::DIRTY_VISUAL;
    if is_inline_current_color_entry(&node.style, StyleKey::LineColor) {
        dirty |= crate::node::DIRTY_CUSTOM;
    }
    dirty
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style_keys::UNIT_POINT;

    #[test]
    fn inherit_inline_style_returns_none_without_inherited_keys_and_overrides_when_present() {
        let base = CssComputed::default();
        let mut inline = StyleSpecified::default();
        let mut inh = InheritedStyle::default();
        inline.set(StyleKey::Width, 100.0, UNIT_POINT);
        assert!(inherit_inline_style(&base, &inline, &inh, None, None).is_none());

        inline.set(StyleKey::FontWeight, 700.0, UNIT_POINT);
        inline.set(StyleKey::TextAlign, 1.0, UNIT_POINT);
        inh.font_weight = 700;
        inh.text_align = 1;
        let derived = inherit_inline_style(&base, &inline, &inh, None, None).expect("inherited override");
        assert_eq!(derived.font_weight, 700);
        assert_eq!(derived.text_align, CssTextAlign::Center);
    }

    #[test]
    fn inherit_inline_style_syncs_text_decoration_clear_and_set() {
        // Inline `textDecoration: 'none'` on `<s>` clears UA `line_through_in_effect` when parent has none.
        let mut s_css = CssComputed::default();
        s_css.text_decoration_line_through = true;
        s_css.line_through_in_effect = true;
        let mut clear_inline = StyleSpecified::default();
        clear_inline.set(StyleKey::TextDecoration, 0.0, UNIT_POINT);
        let cleared = inherit_inline_style(&s_css, &clear_inline, &InheritedStyle::default(), None, None)
            .expect("text-decoration override");
        assert!(!cleared.text_decoration_line_through);
        assert!(!cleared.line_through_in_effect);

        // When a non-atomic parent already has `line_through_in_effect`, inline `none` cannot erase it.
        let mut parent_struck = CssComputed::default();
        parent_struck.line_through_in_effect = true;
        let kept = inherit_inline_style(
            &s_css,
            &clear_inline,
            &InheritedStyle::default(),
            Some(&parent_struck),
            None,
        )
        .expect("text-decoration override");
        assert!(!kept.text_decoration_line_through);
        assert!(kept.line_through_in_effect);

        // An atomic child (`display: inline-block`) does not inherit ancestor decorations.
        let mut atomic_css = s_css.clone();
        atomic_css.display = CssDisplay::InlineBlock;
        let atomic_cleared = inherit_inline_style(
            &atomic_css,
            &clear_inline,
            &InheritedStyle::default(),
            Some(&parent_struck),
            None,
        )
        .expect("atomic text-decoration override");
        assert!(!atomic_cleared.line_through_in_effect);

        // Inline `textDecoration: 'line-through'` on `<span>` propagates `line_through_in_effect`.
        let span_css = CssComputed::default();
        let mut strike_inline = StyleSpecified::default();
        strike_inline.set(StyleKey::TextDecoration, 2.0, UNIT_POINT);
        let struck = inherit_inline_style(&span_css, &strike_inline, &InheritedStyle::default(), None, None)
            .expect("line-through override");
        assert!(struck.text_decoration_line_through);
        assert!(struck.line_through_in_effect);
    }

    #[test]
    fn inherit_motion_color_short_circuits_same_color_and_overrides_different_color() {
        let mut css = CssComputed::default();
        css.color = argb_to_rgba(0xFF11_2233);
        assert!(inherit_motion_color(&css, 0xFF11_2233).is_none());
        let updated =
            inherit_motion_color(&css, 0x80AA_BBCC).expect("should clone with updated color");
        assert_eq!(rgba_to_argb(updated.color), 0x80AA_BBCC);
    }

    #[test]
    fn inherit_inline_style_preserves_line_height_factor_normal_and_px() {
        use bake_css::CssLineHeight;
        use crate::style_keys::{UNIT_FR, UNIT_PERCENT};

        let mut base = CssComputed::default();
        base.line_height = CssLineHeight::Px(20.0);

        // Unitless factor (UNIT_FR) inherits as CssLineHeight::Factor, not resolved Px.
        let mut factor_inline = StyleSpecified::default();
        factor_inline.set(StyleKey::LineHeight, 1.5, UNIT_FR);
        let mut inh = InheritedStyle::default();
        inh.line_height = 24.0;
        let factor_css = inherit_inline_style(&base, &factor_inline, &inh, None, None)
            .expect("factor line-height override");
        assert_eq!(factor_css.line_height, CssLineHeight::Factor(1.5));

        // Explicit `normal` (UNIT_AUTO) inherits as CssLineHeight::Normal.
        let mut normal_inline = StyleSpecified::default();
        normal_inline.set(StyleKey::LineHeight, 0.0, UNIT_AUTO);
        inh.line_height = 0.0;
        let normal_css = inherit_inline_style(&base, &normal_inline, &inh, None, None)
            .expect("normal line-height override");
        assert_eq!(normal_css.line_height, CssLineHeight::Normal);

        // Explicit px and percentage inherit as resolved CssLineHeight::Px.
        let mut pct_inline = StyleSpecified::default();
        pct_inline.set(StyleKey::LineHeight, 150.0, UNIT_PERCENT);
        inh.line_height = 24.0;
        let pct_css = inherit_inline_style(&base, &pct_inline, &inh, None, None)
            .expect("percent line-height override");
        assert_eq!(pct_css.line_height, CssLineHeight::Px(24.0));

        // Negative inline line-height is invalid and leaves CSS line-height untouched.
        let mut bad_inline = StyleSpecified::default();
        bad_inline.set(StyleKey::LineHeight, -1.5, UNIT_FR);
        let bad_css = inherit_inline_style(&base, &bad_inline, &inh, None, None)
            .expect("inline entry inspected");
        assert_eq!(bad_css.line_height, CssLineHeight::Px(20.0));
    }

    #[test]
    fn an_inline_font_size_keeps_its_share_of_medium_only_when_it_is_relative() {
        use crate::style_keys::{UNIT_EM, UNIT_PERCENT, UNIT_REM};
        let medium = CssComputed::default();
        let mut absolute = CssComputed::default();
        absolute.font_size_keyword_factor = None;
        let factor = |unit, value, parent: Option<&CssComputed>, root: Option<&CssComputed>| {
            let mut inline = StyleSpecified::default();
            inline.set(StyleKey::FontSize, value, unit);
            let css = inherit_inline_style(&medium, &inline, &InheritedStyle::default(), parent, root);
            css.expect("font-size override").font_size_keyword_factor
        };
        for (unit, value) in [(UNIT_POINT, 15.0), (UNIT_REM, 1.0)] {
            assert_eq!(factor(unit, value, Some(&medium), None), None);
        }
        for (unit, value) in [(UNIT_EM, 1.5), (UNIT_PERCENT, 150.0)] {
            assert_eq!(factor(unit, value, Some(&medium), Some(&absolute)), Some(1.5));
            assert_eq!(factor(unit, value, Some(&absolute), Some(&medium)), None);
            // An element at the top of the tree has the page's root as its parent.
            assert_eq!(factor(unit, value, None, Some(&medium)), Some(1.5));
        }
    }
}
