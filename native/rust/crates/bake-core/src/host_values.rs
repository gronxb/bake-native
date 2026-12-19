//! Value translations between the frozen callback ABI and native host payloads.
use crate::{
    controls::{ControlKind, ControlState},
    sticky, style,
    tags::*,
};
use bake_host::{self as host, HostNodeKind as Kind};

pub fn kind(vk: u32, ctrl: Option<&ControlState>) -> Kind {
    match vk {
        VIEW_KIND_TEXT => Kind::Text,
        VIEW_KIND_IMAGE => Kind::Image,
        VIEW_KIND_SCROLL => Kind::ScrollView,
        VIEW_KIND_LIST => Kind::List,
        VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA => Kind::TextInput,
        VIEW_KIND_SVG => Kind::Svg,
        VIEW_KIND_MODAL => Kind::Modal,
        VIEW_KIND_CUSTOM | VIEW_KIND_VIDEO | VIEW_KIND_HEADER | VIEW_KIND_TABBAR => Kind::Custom,
        VIEW_KIND_CONTROL => match ctrl.map(|c| c.kind) {
            Some(ControlKind::Slider) => Kind::Slider,
            Some(ControlKind::Toggle | ControlKind::Checkbox | ControlKind::Radio) => Kind::Switch,
            Some(ControlKind::Spinner) => Kind::ActivityIndicator,
            _ => Kind::Custom,
        },
        _ => Kind::View,
    }
}

/// ControlPatch has a fixed set of broad kinds. Keep the subtype in the
/// creation arguments, independent of optional custom payloads sent later.
pub fn view_args(tag: Tag, vk: u32, ctrl: Option<&ControlState>, custom: u32) -> (Kind, u32) {
    use crate::custom_view::*;
    let id = match vk {
        VIEW_KIND_HEADER => CUSTOM_TYPE_HEADER,
        VIEW_KIND_TABBAR => CUSTOM_TYPE_TABBAR,
        VIEW_KIND_CONTROL => match ctrl.map(|c| c.kind) {
            Some(ControlKind::Checkbox) => CUSTOM_TYPE_CHECKBOX,
            Some(ControlKind::Radio) => CUSTOM_TYPE_RADIO,
            Some(ControlKind::Select) => CUSTOM_TYPE_SELECT,
            Some(ControlKind::Progress) => CUSTOM_TYPE_PROGRESS,
            Some(ControlKind::Meter) => CUSTOM_TYPE_METER,
            Some(ControlKind::Date) => CUSTOM_TYPE_DATE,
            Some(ControlKind::Time) => CUSTOM_TYPE_TIME,
            Some(ControlKind::DateTime) => CUSTOM_TYPE_DATETIME,
            Some(ControlKind::Color) => CUSTOM_TYPE_COLOR,
            _ => 0,
        },
        _ => custom,
    };
    // The callback vocabulary has no distinct WebView or Root codes.
    match tag {
        Tag::WebView => (Kind::WebView, custom),
        Tag::Root => (Kind::Root, 0),
        _ => (kind(vk, ctrl), id),
    }
}

/// Chrome, video and controls have dedicated callback codes even when the
/// native host uses a custom type discriminator.
pub fn legacy_custom_kind(id: u32) -> u32 {
    use crate::custom_view::*;
    match id {
        CUSTOM_TYPE_HEADER => VIEW_KIND_HEADER,
        CUSTOM_TYPE_TABBAR => VIEW_KIND_TABBAR,
        CUSTOM_TYPE_VIDEO => VIEW_KIND_VIDEO,
        CUSTOM_TYPE_CHECKBOX..=CUSTOM_TYPE_COLOR => VIEW_KIND_CONTROL,
        _ => VIEW_KIND_CUSTOM,
    }
}

pub fn view_kind(k: Kind) -> u32 {
    match k {
        Kind::Text => VIEW_KIND_TEXT,
        Kind::Image => VIEW_KIND_IMAGE,
        Kind::ScrollView => VIEW_KIND_SCROLL,
        Kind::List => VIEW_KIND_LIST,
        Kind::TextInput => VIEW_KIND_INPUT,
        Kind::Svg => VIEW_KIND_SVG,
        Kind::Modal => VIEW_KIND_MODAL,
        Kind::Custom | Kind::WebView => VIEW_KIND_CUSTOM,
        Kind::Switch | Kind::Slider | Kind::ActivityIndicator => VIEW_KIND_CONTROL,
        Kind::View | Kind::Root => VIEW_KIND_VIEW,
    }
}

pub fn control(c: &ControlState) -> host::ControlPatch {
    use host::ControlKind as K;
    host::ControlPatch {
        kind: match c.kind {
            ControlKind::TextInput | ControlKind::TextArea => K::TextInput,
            ControlKind::Toggle | ControlKind::Checkbox | ControlKind::Radio => K::Switch,
            ControlKind::Slider => K::Slider,
            ControlKind::Spinner => K::ActivityIndicator,
            _ => K::None,
        },
        value_ptr: c.value.as_ptr(),
        value_len: c.value.len(),
        placeholder_ptr: c.placeholder.as_ptr(),
        placeholder_len: c.placeholder.len(),
        placeholder_argb: c.placeholder_color_argb.unwrap_or_default(),
        checked: c.checked.into(),
        disabled: c.disabled.into(),
        read_only: c.read_only.into(),
        secure: c.secure.into(),
        multiline: c.multiline.into(),
        numeric_value: c.numeric_value,
        min: c.min,
        max: if c.kind == ControlKind::Slider && c.min == 0. && c.max == 0. {
            100.
        } else {
            c.max
        },
        step: c.step,
    }
}

// Require identical field names and types in both directions, without assuming
// identical padding, alignment or field order.
macro_rules! mirror {
    ($a:path, $b:path, $($field:ident),+) => {
        impl From<$a> for $b {
            fn from(v:$a)->Self { Self { $($field:v.$field),+ } }
        }
        impl From<$b> for $a {
            fn from(v:$b)->Self { Self { $($field:v.$field),+ } }
        }
    }
}
mirror!(
    style::ShadowSpec,
    host::ShadowSpec,
    color_argb,
    offset_x,
    offset_y,
    radius,
    opacity,
    elevation
);
mirror!(
    style::GradientSpec,
    host::GradientSpec,
    angle_deg,
    stop_count,
    colors,
    stops
);
mirror!(style::Transform2D, host::Transform2D, a, b, c, d, tx, ty);
mirror!(
    sticky::StickyConstraint,
    host::StickyConstraint,
    edge_mask,
    inset_top,
    inset_right,
    inset_bottom,
    inset_left,
    flow_x,
    flow_y,
    flow_w,
    flow_h,
    limit_x,
    limit_y,
    limit_w,
    limit_h
);

impl From<style::AppliedVisual> for host::ResolvedVisual {
    fn from(v: style::AppliedVisual) -> Self {
        Self {
            radius: [v.radius_tl, v.radius_tr, v.radius_br, v.radius_bl],
            border_colors: [v.border_argb; 4],
            backdrop_blur: 0.,
            bg_argb: v.bg_argb,
            border_curve: v.border_curve,
            border_width: v.border_width,
            border_widths: v.border_widths,
            border_argb: v.border_argb,
            border_style: v.border_style,
            opacity: v.opacity,
            overflow_clip: v.overflow_clip,
            z_index: v.z_index,
            filter_blur: v.filter_blur,
            background_clip: v.background_clip,
            shadow: v.shadow.into(),
            gradient: v.gradient.into(),
        }
    }
}

impl From<host::ResolvedVisual> for style::AppliedVisual {
    fn from(v: host::ResolvedVisual) -> Self {
        Self {
            radius_tl: v.radius[0],
            radius_tr: v.radius[1],
            radius_br: v.radius[2],
            radius_bl: v.radius[3],
            bg_argb: v.bg_argb,
            border_curve: v.border_curve,
            border_width: v.border_width,
            border_widths: v.border_widths,
            border_argb: v.border_argb,
            border_style: v.border_style,
            opacity: v.opacity,
            overflow_clip: v.overflow_clip,
            z_index: v.z_index,
            filter_blur: v.filter_blur,
            background_clip: v.background_clip,
            shadow: v.shadow.into(),
            gradient: v.gradient.into(),
        }
    }
}

pub fn image(src: &str, s: style::AppliedImageSpec) -> host::ResolvedImage {
    host::ResolvedImage::from_str(
        src,
        s.object_fit,
        s.pos_x_pct,
        s.pos_x_px,
        s.pos_y_pct,
        s.pos_y_px,
        [s.inset_top, s.inset_right, s.inset_bottom, s.inset_left],
    )
}

pub fn custom(
    custom_type_id: u32,
    text: Option<&str>,
    points: Option<&[f32]>,
    accent_argb: u32,
) -> host::CustomPayload {
    let mut value = host::CustomPayload {
        custom_type_id,
        accent_argb,
        ..Default::default()
    };
    if let Some(s) = text {
        value.utf8_ptr = s.as_ptr();
        value.utf8_len = s.len();
    }
    if let Some(pts) = points {
        value.floats_ptr = pts.as_ptr();
        value.floats_len = pts.len();
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_visual_round_trip_keeps_corner_and_side_order() {
        let v = host::ResolvedVisual {
            radius: [1., 2., 3., 4.],
            border_widths: [4., 3., 2., 1.],
            opacity: 0.4,
            ..Default::default()
        };
        assert_eq!(host::ResolvedVisual::from(style::AppliedVisual::from(v)), v);
    }
    #[test]
    fn slider_defaults_only_apply_to_the_zero_pair() {
        for (kind, min, max, expected) in [
            (ControlKind::Slider, 0., 0., 100.),
            (ControlKind::Slider, -5., 0., 0.),
            (ControlKind::Slider, 0., 1., 1.),
            (ControlKind::Meter, 0., 0., 0.),
        ] {
            let patch = control(&ControlState {
                kind,
                min,
                max,
                ..Default::default()
            });
            assert_eq!((patch.min, patch.max), (min, expected));
        }
    }

    #[test]
    fn tag_codes_match_native_kinds_and_preserve_precise_creation_arguments() {
        let mut doc = crate::doc::Doc::new_with_host(host::MockHostConfig::default(), host::MockHostConfig::ROOT_ID);
        assert_eq!(TAG_COUNT, 14);
        for (raw, expected) in [
            Kind::View, Kind::Text, Kind::Image, Kind::ScrollView, Kind::List, Kind::TextInput,
            Kind::Switch, Kind::Slider, Kind::ActivityIndicator, Kind::Modal, Kind::Svg,
            Kind::WebView, Kind::Custom, Kind::Root,
        ].into_iter().enumerate() {
            assert_eq!(raw, expected as usize);
            let name = format!("{expected:?}");
            let tag = Tag::from_u32(raw as u32).unwrap();
            assert_eq!(Tag::from_name(&name), Some(tag));
            unsafe {
                let ptr = if tag == Tag::Root {
                    assert!(doc.create_node(tag).is_null());
                    doc.root
                } else {
                    doc.create_node(tag)
                };
                assert_eq!((*ptr).kind, tag);
                if tag == Tag::Text {
                    doc.set_text(ptr, "label");
                }
                let n = &*ptr;
                let args = view_args(n.kind, n.effective_view_kind(), n.control.as_ref(), n.custom_type_id());
                assert_eq!(args.0, expected);
            }
        }
        assert!(Tag::from_u32(14).is_none());
        assert!(Tag::from_u32(u32::MAX).is_none());
        assert!(Tag::from_name("div").is_none());
    }

    #[test]
    fn legacy_kind_codes_round_trip() {
        for k in [
            Kind::View,
            Kind::Text,
            Kind::Image,
            Kind::ScrollView,
            Kind::List,
            Kind::TextInput,
            Kind::Svg,
            Kind::Modal,
            Kind::Custom,
        ] {
            assert_eq!(kind(view_kind(k), None), k);
        }
    }
}
