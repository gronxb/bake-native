use crate::controls::ControlKind;
use crate::node::Node;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::{AppliedTextMeta, AppliedVisual, GradientSpec, StyleComputed};
use crate::tags::{
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM,
    VIEW_KIND_IMAGE, VIEW_KIND_INPUT, VIEW_KIND_SVG, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};

/// Whether Chromium paints the author's background under `node`: a checkbox, radio, switch or
/// range control with `appearance: auto`, and a progress bar (whose bar covers its box), draw only
/// their platform look; every other control (select, meter, date / time / color inputs, spinner)
/// paints its background behind the control.
fn paints_background(node: &Node) -> bool {
    match node.control.as_ref().map(|c| c.kind) {
        Some(ControlKind::Progress) => false,
        Some(ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle | ControlKind::Slider) => {
            !node.computed.appearance_auto
        }
        _ => true,
    }
}

/// The background color the host paints for `node` (transparent where Chromium paints none).
pub(super) fn painted_background(node: &Node) -> u32 {
    if paints_background(node) {
        node.computed.background_color
    } else {
        0
    }
}

pub(super) fn build_applied_visual(node: &Node) -> AppliedVisual {
    let paints = paints_background(node);
    let visual = AppliedVisual {
        bg_argb: if paints { node.computed.background_color } else { 0 },
        radius_tl: node.computed.border_radius_tl,
        radius_tr: node.computed.border_radius_tr,
        radius_br: node.computed.border_radius_br,
        radius_bl: node.computed.border_radius_bl,
        border_curve: (node.computed.border_curve & 0x01)
            | if node.computed.border_is_ring { 0x02 } else { 0 }
            // The packed visual byte keeps the author z-index intact for native hosts.
            | if crate::events::paints_above_flow(node) || node.computed.z_index > 0 { 0x04 } else { 0 }
            // Bit 3 (0x08): `pointer-events: none` (1) or `box-none` (2) — self passes hit-tests through.
            | if matches!(node.computed.inherited.pointer_events, 1 | 2) { 0x08 } else { 0 },
        border_width: node.computed.uniform_border_width(),
        border_argb: node.computed.active_border_color(),
        opacity: node.computed.opacity,
        shadow: node.computed.shadow,
        overflow_clip: node.computed.overflow_x != 0 || node.computed.overflow_y != 0,
        z_index: node.computed.z_index,
        gradient: if paints {
            node.computed.gradient
        } else {
            GradientSpec::default()
        },
        border_style: (node.computed.border_style & 0x0F) | (node.computed.border_sides_mask() << 4),
        filter_blur: node.computed.filter_blur,
        background_clip: node.computed.background_clip,
        border_widths: [
            node.computed.border_width_top,
            node.computed.border_width_right,
            node.computed.border_width_bottom,
            node.computed.border_width_left,
        ],
    };
    // Empty `clip-path` (e.g. Tailwind `.sr-only` `clip-path: inset(50%)`): neither the box nor
    // its descendants paint, while layout and accessibility stay intact.
    if node.computed.clip_path_empty {
        return AppliedVisual {
            opacity: 0.0,
            bg_argb: 0,
            border_width: 0.0,
            border_argb: 0,
            shadow: crate::style::ShadowSpec::default(),
            gradient: GradientSpec::default(),
            border_style: 0,
            border_widths: [0.0; 4],
            ..visual
        };
    }
    // `visibility: hidden`: the box paints nothing of its own (Chromium), keeping its place,
    // opacity and clip; a descendant with `visibility: visible` still paints. Its text is
    // transparent (build_applied_text_meta).
    if node.computed.inherited.visibility == 1 {
        // A view the platform draws (an image, a field, a control) has no descendants that
        // could be visible: the whole view is not drawn.
        let platform_drawn = matches!(
            node.effective_view_kind(),
            VIEW_KIND_IMAGE
                | VIEW_KIND_SVG
                | VIEW_KIND_INPUT
                | VIEW_KIND_TEXTAREA
                | VIEW_KIND_CONTROL
                | VIEW_KIND_CUSTOM
                | VIEW_KIND_VIDEO
        );
        return AppliedVisual {
            opacity: if platform_drawn { 0.0 } else { visual.opacity },
            bg_argb: 0,
            border_width: 0.0,
            border_argb: 0,
            shadow: crate::style::ShadowSpec::default(),
            gradient: GradientSpec::default(),
            border_style: 0,
            border_widths: [0.0; 4],
            ..visual
        };
    }
    // A part of a collapsed-border table paints its share of the table's lines, solid (other
    // styles fail closed), never its own border.
    match node.table_paint {
        Some(p) => {
            let mask = p
                .widths
                .iter()
                .enumerate()
                .fold(0u8, |m, (i, &w)| if w > 0.0 { m | (1 << i) } else { m });
            AppliedVisual {
                border_width: p.widths.iter().fold(0.0f32, |m, &w| m.max(w)),
                border_argb: p.color,
                border_style: mask << 4,
                border_widths: p.widths,
                ..visual
            }
        }
        None => visual,
    }
}

pub(super) fn build_applied_text_meta(node: &Node, insets: [f32; 4]) -> AppliedTextMeta {
    let effective_max_lines = if node.computed.inherited.white_space == 1 {
        1
    } else {
        node.computed.number_of_lines
    };
    AppliedTextMeta {
        // `visibility: hidden` text is not drawn (it keeps its line boxes).
        argb: if node.computed.inherited.visibility == 1 {
            0
        } else {
            node.computed.inherited.color
        },
        font_size: node.computed.inherited.font_size,
        weight: node.computed.inherited.font_weight,
        italic: u8::from(node.computed.inherited.font_style != 0),
        max_lines: effective_max_lines,
        text_align: node.computed.inherited.text_align,
        text_decoration: node.computed.text_decoration,
        // A line clamp (`line-clamp`, RN `numberOfLines`) ends its last line in an ellipsis
        // whatever `text-overflow` says; `white-space: nowrap` (also one line) only clips.
        text_overflow: if node.computed.number_of_lines > 0 {
            1
        } else {
            node.computed.text_overflow
        },
        direction: node.computed.inherited.direction,
        text_transform: node.computed.inherited.text_transform,
        line_height: node.computed.inherited.line_height,
        letter_spacing: node.computed.inherited.letter_spacing,
        inset_top: insets[0],
        inset_right: insets[1],
        inset_bottom: insets[2],
        inset_left: insets[3],
    }
}

/// Propagates parent non-inherited text presentation (`text-overflow: ellipsis`,
/// `-webkit-line-clamp`, and active `text-decoration` lines) onto an anonymous `#text` run.
pub(super) fn propagate_text_run_non_inherited(parent: &StyleComputed, child: &mut StyleComputed) {
    if parent.overflow_x != 0 && parent.text_overflow == 1 {
        child.text_overflow = 1;
    }
    if parent.number_of_lines > 0 && child.number_of_lines == 0 {
        child.number_of_lines = parent.number_of_lines;
    }
    if parent.text_decoration != 0 {
        child.text_decoration |= parent.text_decoration;
    }
}

/// Propagates active underline / line-through decorations (`text_decoration & 3`) from a parent
/// onto a non-atomic element on the zero-CSS fast path (CSS Text Decoration 3 §3.1).
pub(super) fn propagate_non_atomic_text_decoration(
    parent: &StyleComputed,
    child: &mut StyleComputed,
) {
    let atomic = matches!(child.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
        || matches!(child.position, POSITION_ABSOLUTE | POSITION_FIXED);
    if !atomic {
        child.text_decoration |= parent.text_decoration & 3;
    }
}

/// Whether any text-shaping / line-breaking metric changed between `old` and `new` (or the CSS
/// `font-family` list changed), requiring the layout tree to re-measure the text leaf.
pub(super) fn text_metrics_differ(
    old: &StyleComputed,
    new: &StyleComputed,
    font_family_changed: bool,
) -> bool {
    let oi = &old.inherited;
    let ni = &new.inherited;
    font_family_changed
        || new.number_of_lines != old.number_of_lines
        || ni.direction != oi.direction
        || ni.font_size.to_bits() != oi.font_size.to_bits()
        || ni.font_weight != oi.font_weight
        || ni.font_style != oi.font_style
        || ni.line_height.to_bits() != oi.line_height.to_bits()
        || ni.letter_spacing.to_bits() != oi.letter_spacing.to_bits()
        || ni.text_transform != oi.text_transform
        || ni.white_space != oi.white_space
        || ni.word_break != oi.word_break
        || ni.overflow_wrap != oi.overflow_wrap
        || ni.font_variant_numeric != oi.font_variant_numeric
}

#[cfg(test)]
mod tests {
    use super::{
        propagate_non_atomic_text_decoration, propagate_text_run_non_inherited, text_metrics_differ,
    };
    use crate::sticky::POSITION_ABSOLUTE;
    use crate::style::{InheritedStyle, StyleComputed, StyleSpecified};
    use crate::tags::{Tag, DISPLAY_INLINE_BLOCK};

    #[test]
    fn text_run_propagates_clipping_and_text_decoration_from_parent() {
        let mut parent = StyleComputed::resolve(
            Tag::S,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        parent.overflow_x = 1;
        parent.text_overflow = 1;
        parent.number_of_lines = 2;

        let mut child = StyleComputed::resolve(
            Tag::Text,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        assert_eq!(child.text_decoration, 0);
        propagate_text_run_non_inherited(&parent, &mut child);
        assert_eq!(child.text_decoration, 2);
        assert_eq!(child.text_overflow, 1);
        assert_eq!(child.number_of_lines, 2);
    }

    #[test]
    fn text_metrics_differ_detects_line_clamp_and_font_metric_changes() {
        let base = StyleComputed::resolve(
            Tag::Span,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        assert!(!text_metrics_differ(&base, &base, false));
        assert!(text_metrics_differ(&base, &base, true));
        let mut clamped = base;
        clamped.number_of_lines = 2;
        assert!(text_metrics_differ(&base, &clamped, false));
        let mut sized = base;
        sized.inherited.font_size = 20.0;
        assert!(text_metrics_differ(&base, &sized, false));
    }

    #[test]
    fn non_atomic_text_decoration_propagates_and_stops_at_atomic_boxes() {
        let parent = StyleComputed::resolve(
            Tag::S,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        let mut inline_child = StyleComputed::resolve(
            Tag::Span,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        propagate_non_atomic_text_decoration(&parent, &mut inline_child);
        assert_eq!(inline_child.text_decoration, 2);

        let mut inline_block = StyleComputed::resolve(
            Tag::Span,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        inline_block.display = DISPLAY_INLINE_BLOCK;
        propagate_non_atomic_text_decoration(&parent, &mut inline_block);
        assert_eq!(inline_block.text_decoration, 0);

        let mut abs_child = StyleComputed::resolve(
            Tag::Span,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        abs_child.position = POSITION_ABSOLUTE;
        propagate_non_atomic_text_decoration(&parent, &mut abs_child);
        assert_eq!(abs_child.text_decoration, 0);
    }
}
