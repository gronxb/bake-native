//! Inline-style and motion-color inheritance overrides for the `bake-css` cascade.

use bake_css::{ComputedStyle as CssComputed, CssDisplay, CssLineHeight, CssPosition, CssTextAlign};

use super::convert::{argb_to_rgba, rgba_to_argb};
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::{InheritedStyle, StyleSpecified};
use crate::style_keys::StyleKey;
use crate::tags::{DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX};

/// The cascade parent `node`'s children inherit from: its stylesheet style with its own inline
/// `style` on top for the inherited text properties and propagating text decorations. Inline style
/// is part of the cascade (CSS Cascade 4 §6.1), so a child inherits a parent's inline `font-weight`
/// or `text-decoration` as it inherits a class's; on native every RN style is inline. None when
/// the inline style sets none of them.
pub(crate) fn inherit_inline_style(
    css: &CssComputed,
    inline: &StyleSpecified,
    inherited: &InheritedStyle,
    parent_css: Option<&CssComputed>,
) -> Option<CssComputed> {
    let mut out: Option<CssComputed> = None;
    for entry in &inline.entries {
        let Some(key) = StyleKey::from_u16(entry.key) else {
            continue;
        };
        if !matches!(
            key,
            StyleKey::Color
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
            StyleKey::Color => o.color = argb_to_rgba(inherited.color),
            StyleKey::FontSize => o.font_size = f64::from(inherited.font_size),
            StyleKey::FontWeight => o.font_weight = i64::from(inherited.font_weight),
            StyleKey::FontStyle => o.italic = inherited.font_style == 1,
            StyleKey::LetterSpacing => o.letter_spacing = f64::from(inherited.letter_spacing),
            StyleKey::LineHeight if inherited.line_height > 0.0 => {
                o.line_height = CssLineHeight::Px(f64::from(inherited.line_height));
            }
            StyleKey::LineHeight => o.line_height = CssLineHeight::Normal,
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
        assert!(inherit_inline_style(&base, &inline, &inh, None).is_none());

        inline.set(StyleKey::FontWeight, 700.0, UNIT_POINT);
        inline.set(StyleKey::TextAlign, 1.0, UNIT_POINT);
        inh.font_weight = 700;
        inh.text_align = 1;
        let derived = inherit_inline_style(&base, &inline, &inh, None).expect("inherited override");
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
        let cleared = inherit_inline_style(&s_css, &clear_inline, &InheritedStyle::default(), None)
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
        )
        .expect("atomic text-decoration override");
        assert!(!atomic_cleared.line_through_in_effect);

        // Inline `textDecoration: 'line-through'` on `<span>` propagates `line_through_in_effect`.
        let span_css = CssComputed::default();
        let mut strike_inline = StyleSpecified::default();
        strike_inline.set(StyleKey::TextDecoration, 2.0, UNIT_POINT);
        let struck = inherit_inline_style(&span_css, &strike_inline, &InheritedStyle::default(), None)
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
}
