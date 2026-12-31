//! Copying a single longhand from an initial or parent `ComputedStyle` (`inherit`/`initial`/`unset`).

use crate::border::MEDIUM_LINE_WIDTH;
use crate::colors::system_color;
use crate::computed::ComputedStyle;
use crate::properties::{Prop, Wide};
use crate::types::Rgba;

use super::StyleResolver;

impl StyleResolver {
    pub(super) fn copy_prop(&self, p: Prop, src: &ComputedStyle, s: &mut ComputedStyle, is_initial: bool) {
        use Prop as P;
        match p {
            P::ColorScheme => s.color_scheme = src.color_scheme,
            P::FontFamily => s.font_family = src.font_family.clone(),
            P::FontSize => {
                s.font_size = src.font_size;
                s.font_size_keyword_factor = src.font_size_keyword_factor;
            }
            P::Color => {
                s.color = if is_initial {
                    system_color("canvastext", s.color_scheme).unwrap_or(Rgba::BLACK)
                } else {
                    src.color
                }
            }
            P::Display => {
                s.display = src.display;
                crate::rare_set!(s.c1, legacy_box, src.c1.legacy_box);
            }
            P::Position => s.position = src.position,
            P::Top => {
                s.top = src.top;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Right => {
                s.right = src.right;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Bottom => {
                s.bottom = src.bottom;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Left => {
                s.left = src.left;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::ZIndex => s.z_index = src.z_index,
            P::BoxSizing => s.box_sizing = src.box_sizing,
            P::Width => {
                s.width = src.width;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Height => {
                s.height = src.height;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MinWidth => {
                s.min_width = src.min_width;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MinHeight => {
                s.min_height = src.min_height;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MaxWidth => {
                s.max_width = src.max_width;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MaxHeight => {
                s.max_height = src.max_height;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MarginTop => s.margin.top = src.margin.top,
            P::MarginRight => s.margin.right = src.margin.right,
            P::MarginBottom => s.margin.bottom = src.margin.bottom,
            P::MarginLeft => s.margin.left = src.margin.left,
            P::PaddingTop => s.padding.top = src.padding.top,
            P::PaddingRight => s.padding.right = src.padding.right,
            P::PaddingBottom => s.padding.bottom = src.padding.bottom,
            P::PaddingLeft => s.padding.left = src.padding.left,
            P::ScrollMarginTop => crate::rare_set!(s.c1, scroll_margin.top, src.c1.scroll_margin.top),
            P::ScrollMarginRight => crate::rare_set!(s.c1, scroll_margin.right, src.c1.scroll_margin.right),
            P::ScrollMarginBottom => crate::rare_set!(s.c1, scroll_margin.bottom, src.c1.scroll_margin.bottom),
            P::ScrollMarginLeft => crate::rare_set!(s.c1, scroll_margin.left, src.c1.scroll_margin.left),
            P::ScrollPaddingTop => crate::rare_set!(s.c1, scroll_padding.top, src.c1.scroll_padding.top),
            P::ScrollPaddingRight => crate::rare_set!(s.c1, scroll_padding.right, src.c1.scroll_padding.right),
            P::ScrollPaddingBottom => crate::rare_set!(s.c1, scroll_padding.bottom, src.c1.scroll_padding.bottom),
            P::ScrollPaddingLeft => crate::rare_set!(s.c1, scroll_padding.left, src.c1.scroll_padding.left),
            P::BorderTopWidth => s.border_width.top = if is_initial { MEDIUM_LINE_WIDTH } else { src.border_width.top },
            P::BorderRightWidth => s.border_width.right = if is_initial { MEDIUM_LINE_WIDTH } else { src.border_width.right },
            P::BorderBottomWidth => s.border_width.bottom = if is_initial { MEDIUM_LINE_WIDTH } else { src.border_width.bottom },
            P::BorderLeftWidth => s.border_width.left = if is_initial { MEDIUM_LINE_WIDTH } else { src.border_width.left },
            P::BorderTopStyle => s.border_style.top.clone_from(&src.border_style.top),
            P::BorderRightStyle => s.border_style.right.clone_from(&src.border_style.right),
            P::BorderBottomStyle => s.border_style.bottom.clone_from(&src.border_style.bottom),
            P::BorderLeftStyle => s.border_style.left.clone_from(&src.border_style.left),
            P::BorderTopColor => s.border_color.top = if is_initial { s.color } else { src.border_color.top },
            P::BorderRightColor => s.border_color.right = if is_initial { s.color } else { src.border_color.right },
            P::BorderBottomColor => s.border_color.bottom = if is_initial { s.color } else { src.border_color.bottom },
            P::BorderLeftColor => s.border_color.left = if is_initial { s.color } else { src.border_color.left },
            P::BorderTopLeftRadius => {
                s.border_radius.top_left = src.border_radius.top_left;
                s.border_radius_vertical.top_left = src.border_radius_vertical.top_left;
            }
            P::BorderTopRightRadius => {
                s.border_radius.top_right = src.border_radius.top_right;
                s.border_radius_vertical.top_right = src.border_radius_vertical.top_right;
            }
            P::BorderBottomRightRadius => {
                s.border_radius.bottom_right = src.border_radius.bottom_right;
                s.border_radius_vertical.bottom_right = src.border_radius_vertical.bottom_right;
            }
            P::BorderBottomLeftRadius => {
                s.border_radius.bottom_left = src.border_radius.bottom_left;
                s.border_radius_vertical.bottom_left = src.border_radius_vertical.bottom_left;
            }
            P::OverflowX => s.overflow_x = src.overflow_x,
            P::OverflowY => s.overflow_y = src.overflow_y,
            P::BackgroundColor => s.background_color = src.background_color,
            P::BackgroundImage => {
                crate::rare_set!(s.bg, background_image, src.bg.background_image.clone());
                crate::rare_set!(s.bg, background_gradient, src.bg.background_gradient.clone());
                crate::rare_set!(s.bg, background_radial, src.bg.background_radial.clone());
                crate::rare_set!(s.bg, background_conic, src.bg.background_conic.clone());
            }
            P::Opacity => s.opacity = src.opacity,
            P::Visibility => s.visibility = src.visibility,
            P::FontWeight => s.font_weight = src.font_weight,
            P::FontStyle => s.italic = src.italic,
            P::LineHeight => s.line_height = src.line_height,
            P::LetterSpacing => s.letter_spacing = src.letter_spacing,
            P::TextAlign => s.text_align = src.text_align,
            P::Direction => s.direction = src.direction,
            P::UnicodeBidi => s.unicode_bidi = src.unicode_bidi,
            // The declared map carries it (the core resolves it against the border box).
            P::TransformOrigin => {}
            P::TextDecorationLine => {
                s.text_decoration_underline = src.text_decoration_underline;
                s.text_decoration_line_through = src.text_decoration_line_through;
                s.text_decoration_overline = src.text_decoration_overline;
            }
            P::TextTransform => s.text_transform = src.text_transform,
            P::WhiteSpace => s.white_space = src.white_space,
            P::ListStyleType => s.list_style_type.clone_from(&src.list_style_type),
            P::Cursor => s.cursor.clone_from(&src.cursor),
            P::Appearance => s.appearance = src.appearance,
            P::Transform => s.set_own_transform(src.own_transform().to_vec()),
            P::Translate | P::Rotate | P::Scale => {
                let mut ind = s.motion.individual_transforms;
                let from = src.motion.individual_transforms;
                match p {
                    P::Translate => ind.translate = from.translate,
                    P::Rotate => ind.rotate = from.rotate,
                    _ => ind.scale = from.scale,
                }
                s.set_individual_transforms(ind);
            }
            P::TransitionProperty | P::TransitionDuration | P::TransitionTimingFunction | P::TransitionDelay => {
                crate::rare_set!(s.motion, transitions, src.motion.transitions.clone())
            }
            P::AnimationName
            | P::AnimationDuration
            | P::AnimationTimingFunction
            | P::AnimationDelay
            | P::AnimationIterationCount
            | P::AnimationDirection
            | P::AnimationFillMode => crate::rare_set!(s.motion, animations, src.motion.animations.clone()),
            P::FlexDirection => s.flex_direction = src.flex_direction,
            P::FlexWrap => s.flex_wrap = src.flex_wrap,
            P::JustifyContent => s.justify_content = src.justify_content,
            P::AlignItems => s.align_items = src.align_items,
            P::AlignSelf => s.align_self = src.align_self,
            P::AlignContent => s.align_content = src.align_content,
            P::JustifyItems => s.justify_items = src.justify_items,
            P::JustifySelf => s.justify_self = src.justify_self,
            P::FlexGrow => s.flex_grow = src.flex_grow,
            P::FlexShrink => s.flex_shrink = src.flex_shrink,
            P::FlexBasis => s.flex_basis = src.flex_basis,
            P::Order => s.order = src.order,
            P::RowGap => s.row_gap = src.row_gap,
            P::ColumnGap => s.column_gap = src.column_gap,
            P::GridTemplateColumns => crate::rare_set!(s.grid, grid_template_columns, src.grid.grid_template_columns.clone()),
            P::GridTemplateRows => crate::rare_set!(s.grid, grid_template_rows, src.grid.grid_template_rows.clone()),
            P::GridColumnStart => crate::rare_set!(s.grid, grid_column.start, src.grid.grid_column.start.clone()),
            P::GridColumnEnd => crate::rare_set!(s.grid, grid_column.end, src.grid.grid_column.end.clone()),
            P::GridRowStart => crate::rare_set!(s.grid, grid_row.start, src.grid.grid_row.start.clone()),
            P::GridRowEnd => crate::rare_set!(s.grid, grid_row.end, src.grid.grid_row.end.clone()),
            P::GridTemplateAreas => crate::rare_set!(s.grid, grid_template_areas, src.grid.grid_template_areas.clone()),
            P::GridAutoRows => crate::rare_set!(s.grid, grid_auto_rows, src.grid.grid_auto_rows.clone()),
            P::GridAutoColumns => crate::rare_set!(s.grid, grid_auto_columns, src.grid.grid_auto_columns.clone()),
            P::GridAutoFlow => crate::rare_set!(s.grid, grid_auto_flow, src.grid.grid_auto_flow),
            P::Fill => crate::rare_set!(s.svg, fill, src.svg.fill),
            P::Stroke => crate::rare_set!(s.svg, stroke, src.svg.stroke),
            P::StrokeWidth => crate::rare_set!(s.svg, stroke_width, src.svg.stroke_width),
            P::FillOpacity => crate::rare_set!(s.svg, fill_opacity, src.svg.fill_opacity),
            P::StrokeOpacity => crate::rare_set!(s.svg, stroke_opacity, src.svg.stroke_opacity),
            P::AccentColor => crate::rare_set!(s.fx, accent_color, src.fx.accent_color),
            P::FontSynthesisWeight => s.font_synthesis_weight = src.font_synthesis_weight,
            P::FontSynthesisStyle => s.font_synthesis_style = src.font_synthesis_style,
            P::WebkitFontSmoothing => s.font_smoothing = src.font_smoothing,
            P::VerticalAlign => {
                s.vertical_align = src.vertical_align;
                s.vertical_align_length = src.vertical_align_length;
            }
            P::AspectRatio => crate::rare_set!(s.c1, aspect_ratio, src.c1.aspect_ratio),
            P::TextOverflow => crate::rare_set!(s.c1, text_overflow, src.c1.text_overflow),
            P::WebkitLineClamp => crate::rare_set!(s.c1, line_clamp, src.c1.line_clamp),
            P::WebkitBoxOrient => crate::rare_set!(s.c1, box_orient_vertical, src.c1.box_orient_vertical),
            P::WordBreak => crate::rare_set!(s.c1, word_break, src.c1.word_break),
            P::OverflowWrap => crate::rare_set!(s.c1, overflow_wrap, src.c1.overflow_wrap),
            P::PointerEvents => crate::rare_set!(s.c1, pointer_events, src.c1.pointer_events),
            P::UserSelect => crate::rare_set!(s.c1, user_select, src.c1.user_select),
            P::TouchAction => crate::rare_set!(s.c1, touch_action, src.c1.touch_action),
            P::Isolation => crate::rare_set!(s.c1, isolation, src.c1.isolation),
            P::AnchorName => crate::rare_set!(s.c1, anchor_name, src.c1.anchor_name.clone()),
            P::PositionAnchor => crate::rare_set!(s.c1, position_anchor, src.c1.position_anchor.clone()),
            P::PositionTryFallbacks => crate::rare_set!(s.c1, position_try, src.c1.position_try.clone()),
            P::Content => crate::rare_set!(s.c1, content, src.c1.content.clone()),
            P::BoxShadow => crate::rare_set!(s.fx, box_shadow, src.fx.box_shadow.clone()),
            P::TextShadow => crate::rare_set!(s.fx, text_shadow, src.fx.text_shadow.clone()),
            P::OutlineStyle => crate::rare_set!(s.fx, outline_style, src.fx.outline_style),
            P::OutlineWidth => crate::rare_set!(s.fx, outline_width, if is_initial { MEDIUM_LINE_WIDTH } else { src.fx.outline_width }),
            P::OutlineColor => crate::rare_set!(s.fx, outline_color, src.fx.outline_color),
            P::OutlineOffset => crate::rare_set!(s.fx, outline_offset, src.fx.outline_offset),
            P::Filter => crate::rare_set!(s.fx, filter, src.fx.filter.clone()),
            P::BackdropFilter => crate::rare_set!(s.fx, backdrop_filter, src.fx.backdrop_filter.clone()),
            P::ObjectFit => crate::rare_set!(s.bg, object_fit, src.bg.object_fit),
            P::ObjectPosition => crate::rare_set!(s.bg, object_position, src.bg.object_position.clone()),
            P::BackgroundSize => crate::rare_set!(s.bg, background_size, src.bg.background_size.clone()),
            P::BackgroundPosition => crate::rare_set!(s.bg, background_position, src.bg.background_position.clone()),
            P::BackgroundRepeat => crate::rare_set!(s.bg, background_repeat, src.bg.background_repeat),
            P::BackgroundClip => crate::rare_set!(s.bg, background_clip, src.bg.background_clip),
            P::MaskImage => {
                crate::rare_set!(s.bg, mask.image, src.bg.mask.image.clone());
                crate::rare_set!(s.bg, mask.gradient, src.bg.mask.gradient.clone());
                crate::rare_set!(s.bg, mask.radial, src.bg.mask.radial.clone());
                crate::rare_set!(s.bg, mask.conic, src.bg.mask.conic.clone());
            }
            P::MaskSize => crate::rare_set!(s.bg, mask.size, src.bg.mask.size.clone()),
            P::MaskPosition => crate::rare_set!(s.bg, mask.position, src.bg.mask.position.clone()),
            P::MaskRepeat => crate::rare_set!(s.bg, mask.repeat, src.bg.mask.repeat),
            P::MaskMode => crate::rare_set!(s.bg, mask.mode, src.bg.mask.mode),
            P::BorderCollapse => crate::rare_set!(s.c1, border_collapse, src.c1.border_collapse),
            P::CaptionSide => crate::rare_set!(s.c1, caption_side, src.c1.caption_side),
            P::FieldSizing => crate::rare_set!(s.c1, field_sizing, src.c1.field_sizing),
            P::ContainerType => crate::rare_set!(s.c1, container_type, src.c1.container_type),
            P::ContainerName => crate::rare_set!(s.c1, container_name, src.c1.container_name.clone()),
            P::TabSize => crate::rare_set!(s.c1, tab_size, src.c1.tab_size),
            P::ClipPath => crate::rare_set!(s.c1, clip_path_empty, src.c1.clip_path_empty),
            P::TextWrap => crate::rare_set!(s.c1, text_wrap, src.c1.text_wrap),
            P::TextUnderlineOffset => crate::rare_set!(s.c1, text_underline_offset, src.c1.text_underline_offset),
            P::FontVariantNumeric => crate::rare_set!(s.c1, font_variant_numeric, src.c1.font_variant_numeric),
            P::TextIndent | P::FontFeatureSettings | P::FontVariationSettings => {}
        }
    }

    pub(super) fn apply_wide(&self, p: Prop, w: Wide, s: &mut ComputedStyle, parent: &ComputedStyle) {
        let inherit = w == Wide::Inherit || (matches!(w, Wide::Unset | Wide::Revert | Wide::RevertLayer) && p.inherited());
        if inherit && !p.inherited() {
            self.read_parent_box.set(true);
        }
        let src = if inherit { parent } else { &self.initial };
        self.copy_prop(p, src, s, !inherit);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{ColorScheme, Length, MediaEnvironment};

    #[test]
    fn apply_wide_tracks_parent_box_reads_and_initial_overrides() {
        let resolver = StyleResolver::new(&[], MediaEnvironment::new(ColorScheme::Light, 800.0, 600.0));
        let mut parent = ComputedStyle::default();
        parent.width = Length::Px(120.0);
        parent.color = Rgba::rgb(0.2, 0.4, 0.6);

        let mut child = ComputedStyle::default();
        child.color = Rgba::rgb(0.9, 0.1, 0.1);
        child.border_width.top = 10.0;

        // Explicit inherit on a non-inherited property marks `read_parent_box`.
        resolver.read_parent_box.set(false);
        resolver.apply_wide(Prop::Width, Wide::Inherit, &mut child, &parent);
        assert_eq!(child.width, Length::Px(120.0));
        assert!(resolver.read_parent_box.get());

        // `unset` on an inherited property inherits without marking `read_parent_box`.
        resolver.read_parent_box.set(false);
        resolver.apply_wide(Prop::Color, Wide::Unset, &mut child, &parent);
        assert_eq!(child.color, parent.color);
        assert!(!resolver.read_parent_box.get());

        // `initial` on border width/color sets medium (3.0) and current `s.color`.
        resolver.apply_wide(Prop::BorderTopWidth, Wide::Initial, &mut child, &parent);
        resolver.apply_wide(Prop::BorderTopColor, Wide::Initial, &mut child, &parent);
        assert_eq!(child.border_width.top, 3.0);
        assert_eq!(child.border_color.top, child.color);
    }
}
