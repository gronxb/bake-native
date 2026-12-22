//! Resolve paint colors without confusing a CSS border with the shadow occupying its slots.
use super::properties::COLORS;
use crate::{
    css_bridge::{argb_to_rgba, extract_box_shadow_and_ring, rgba_to_argb},
    style::{StyleComputed, StyleSpecified},
    style_keys::{StyleKey, UNIT_AUTO},
};
use bake_css::ComputedStyle;
use std::sync::Arc;

pub(super) fn current_color(css: &ComputedStyle, name: &str) -> bool {
    css.declared.get(name).is_none_or(|v| {
        ["currentcolor", "initial", "unset"]
            .iter()
            .any(|kw| v.trim().eq_ignore_ascii_case(kw))
    })
}

// A spread-only shadow borrows the compact visual's border slots on borderless
// boxes. The CSS colors still belong to the element underneath that ring.
pub(super) fn border_colors(
    style: &StyleComputed,
    css: Option<&ComputedStyle>,
    inline: &StyleSpecified,
) -> [u32; 4] {
    if style.border_is_ring
        && let Some(css) = css
    {
        let b = &css.border_color;
        let mut result = [b.top, b.right, b.bottom, b.left].map(rgba_to_argb);
        let keys = [
            StyleKey::BorderTopColor,
            StyleKey::BorderRightColor,
            StyleKey::BorderBottomColor,
            StyleKey::BorderLeftColor,
        ];
        for (i, key) in keys.into_iter().enumerate() {
            if let Some(entry) = inline.get(key).or_else(|| inline.get(StyleKey::BorderColor)) {
                result[i] = if entry.unit == UNIT_AUTO {
                    style.inherited.color
                } else {
                    entry.value as u32
                };
            } else if current_color(css, COLORS[i]) {
                result[i] = style.inherited.color;
            }
        }
        return result;
    }
    [
        style.border_color_top,
        style.border_color_right,
        style.border_color_bottom,
        style.border_color_left,
    ]
}

pub(super) fn color<'a>(c: &'a mut StyleComputed, name: &str) -> &'a mut u32 {
    match name {
        "border-top-color" => &mut c.border_color_top,
        "border-right-color" => &mut c.border_color_right,
        "border-bottom-color" => &mut c.border_color_bottom,
        "border-left-color" => &mut c.border_color_left,
        "outline-color" => &mut c.outline_color,
        _ => unreachable!(),
    }
}

pub(super) fn apply_shadows(c: &mut StyleComputed, css: &ComputedStyle, inline: &StyleSpecified) {
    let (shadow, ring) = extract_box_shadow_and_ring(&css.fx.box_shadow);
    c.shadow = shadow;
    let (w, col) = ring.unwrap_or_default();
    if c.border_is_ring
        || (ring.is_some()
            && [
                c.border_width_top,
                c.border_width_right,
                c.border_width_bottom,
                c.border_width_left,
            ]
            .iter()
            .all(|w| *w == 0.))
    {
        if ring.is_none() {
            let base = border_colors(c, Some(css), inline);
            for (i, name) in COLORS[..4].iter().enumerate() {
                *color(c, name) = base[i];
            }
        }
        c.border_is_ring = ring.is_some();
        c.border_width_top = w;
        c.border_width_bottom = w;
        c.border_width_left = w;
        c.border_width_right = w;
        if ring.is_some() {
            c.border_color_top = col;
            c.border_color_bottom = col;
            c.border_color_right = col;
            c.border_color_left = col;
        }
    } else {
        c.ring_width = w;
        c.ring_color = col;
    }
}

// An unchanged declaration may resolve to different colors because its
// currentColor (explicit or omitted) follows the element's color.
pub(super) fn shadow_color_only(old: &ComputedStyle, new: &ComputedStyle, old_color: u32) -> bool {
    let (a, b) = (&old.fx.box_shadow, &new.fx.box_shadow);
    !a.is_empty()
        && a.len() == b.len()
        && a != b
        && old.declared.get("box-shadow") == new.declared.get("box-shadow")
        && a.iter().zip(b).all(|(x, y)| {
            x == y
                || (rgba_to_argb(x.color) == old_color
                    && y.color == new.color
                    && bake_css::CssShadow { color: y.color, ..*x } == *y)
        })
}

pub(super) fn follow_color(c: &mut StyleComputed, css: &mut Option<Arc<ComputedStyle>>, layers: &[usize]) {
    let Some(css) = css.as_mut() else { return };
    let css = Arc::make_mut(css);
    let list = &mut css.fx.write().box_shadow;
    for &i in layers {
        if let Some(shadow) = list.get_mut(i) {
            shadow.color = argb_to_rgba(c.inherited.color);
        }
    }
    let (shadow, ring) = extract_box_shadow_and_ring(list);
    c.shadow = shadow;
    if let Some((_, color)) = ring {
        if c.border_is_ring {
            c.border_color_top = color;
            c.border_color_right = color;
            c.border_color_bottom = color;
            c.border_color_left = color;
        } else {
            c.ring_color = color;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_css::{CssShadow, Rgba};
    #[test]
    fn changed_geometry_still_needs_a_shadow_transition() {
        let mut a = ComputedStyle::default();
        a.fx.write().box_shadow.push(CssShadow {
            x: 0.,
            y: 2.,
            blur: 4.,
            spread: 0.,
            inset: false,
            color: Rgba::BLACK,
        });
        let mut b = a.clone();
        b.color = Rgba::WHITE;
        b.fx.write().box_shadow[0].color = b.color;
        assert!(shadow_color_only(&a, &b, 0xff000000));
        b.fx.write().box_shadow[0].blur = 8.;
        assert!(!shadow_color_only(&a, &b, 0xff000000));
    }
}
