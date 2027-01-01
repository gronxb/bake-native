//! Serializable JSON DTOs for Studio snapshots, paint records, and inspector trees.

use bake_core::style::{Frame, Transform2D};
use serde::Serialize;

use crate::format::clean_f32;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedParam {
    pub key: String,
    pub fallback: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HeaderDto {
    /// The little-endian file magic (always `bake_core::baked::BAKED_MAGIC`).
    pub magic: u32,
    pub version: u16,
    pub flags: u16,
    pub node_count: u32,
    pub style_schema: u16,
    pub kind_table: u16,
    pub hbc_identity: String,
    pub ref_width: f32,
    pub ref_height: f32,
    pub nodes_offset: u32,
    pub styles_offset: u32,
    pub floats_offset: u32,
    pub float_count: u32,
    pub strings_offset: u32,
    pub strings_len: u32,
    pub style_count: u32,
    pub css_offset: u32,
    pub css_len: u32,
    pub total_bytes: usize,
    pub detected_params: Vec<DetectedParam>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewportDto {
    pub width: f32,
    pub height: f32,
    pub dpr: f32,
    pub dark_mode: bool,
    pub rtl: bool,
    pub safe_insets: [f32; 4],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StatsDto {
    pub nodes_visited: u32,
    pub live_nodes: u32,
    pub paint_count: usize,
    pub css_bytes: usize,
    pub content_height: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FrameDto {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl From<Frame> for FrameDto {
    fn from(f: Frame) -> Self {
        Self {
            x: clean_f32(f.x),
            y: clean_f32(f.y),
            w: clean_f32(f.w),
            h: clean_f32(f.h),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TransformDto {
    pub a: f32,
    pub b: f32,
    pub c: f32,
    pub d: f32,
    pub tx: f32,
    pub ty: f32,
    pub is_identity: bool,
}

impl From<Transform2D> for TransformDto {
    fn from(t: Transform2D) -> Self {
        Self {
            a: clean_f32(t.a),
            b: clean_f32(t.b),
            c: clean_f32(t.c),
            d: clean_f32(t.d),
            tx: clean_f32(t.tx),
            ty: clean_f32(t.ty),
            is_identity: t.is_identity(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ShadowDto {
    pub color_argb: u32,
    pub offset_x: f32,
    pub offset_y: f32,
    pub radius: f32,
    pub opacity: f32,
    pub elevation: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GradientDto {
    pub angle_deg: f32,
    pub colors: Vec<u32>,
    pub stops: Vec<f32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BgImageDto {
    pub url: String,
    pub size_mode: u8,
    pub repeat_mode: u8,
    pub width_auto: bool,
    pub height_auto: bool,
    pub width_pct: f32,
    pub width_px: f32,
    pub height_pct: f32,
    pub height_px: f32,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum PaintContentDto {
    Box,
    #[serde(rename_all = "camelCase")]
    Text {
        text: String,
        color_argb: u32,
        font_size: f32,
        font_weight: u16,
        italic: bool,
        line_height: f32,
        text_align: u8,
        max_lines: u8,
        ellipsis: bool,
        text_decoration: u8,
        letter_spacing: f32,
        white_space: u8,
        word_break: u8,
        overflow_wrap: u8,
        insets: [f32; 4],
    },
    #[serde(rename_all = "camelCase")]
    Svg {
        xml: String,
        color_argb: u32,
    },
    #[serde(rename_all = "camelCase")]
    Image {
        src: String,
        object_fit: u8,
        pos_x_pct: f32,
        pos_x_px: f32,
        pos_y_pct: f32,
        pos_y_px: f32,
        insets: [f32; 4],
    },
    #[serde(rename_all = "camelCase")]
    Chart {
        points: Vec<f32>,
        line_color_argb: u32,
    },
    #[serde(rename_all = "camelCase")]
    Control {
        control_kind: &'static str,
        value: String,
        placeholder: String,
        checked: bool,
        disabled: bool,
        secure: bool,
        numeric_value: f64,
        min: f64,
        max: f64,
        color_argb: u32,
        font_size: f32,
        font_weight: u16,
        text_align: u8,
        letter_spacing: f32,
        insets: [f32; 4],
        appearance_auto: bool,
    },
    #[serde(rename_all = "camelCase")]
    Header {
        payload: String,
    },
    #[serde(rename_all = "camelCase")]
    TabBar {
        payload: String,
    },
    #[serde(rename_all = "camelCase")]
    SwiftUi {
        payload: String,
    },
    #[serde(rename_all = "camelCase")]
    Custom {
        type_id: u32,
        payload: String,
        floats: Vec<f32>,
    },
    #[serde(rename_all = "camelCase")]
    Video {
        payload: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PaintRecordDto {
    pub node_id: u32,
    pub tag: &'static str,
    pub view_kind: u32,
    pub bounds: FrameDto,
    pub world_box: FrameDto,
    pub transform: TransformDto,
    pub clip_rect: Option<FrameDto>,
    pub content_clip: Option<FrameDto>,
    pub bg_argb: u32,
    pub bg_image: Option<BgImageDto>,
    pub gradient: Option<GradientDto>,
    pub radius: [f32; 4],
    pub border_widths: [f32; 4],
    pub border_colors: [u32; 4],
    pub border_style: u8,
    /// Width, color and offset. Studio does not draw it.
    #[serde(skip)]
    #[cfg_attr(not(feature = "first-screen"), expect(dead_code))]
    pub outline: (f32, u32, f32),
    pub background_clip: u8,
    pub opacity: f32,
    pub shadow: Option<ShadowDto>,
    pub filter_blur: f32,
    pub backdrop_blur: f32,
    pub z_index: i32,
    pub handlers: u32,
    pub content: PaintContentDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InlineStyleDto {
    pub key: String,
    pub unit: &'static str,
    pub value: f64,
    pub formatted: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ComputedSummaryDto {
    pub display: &'static str,
    pub position: &'static str,
    pub flex_direction: &'static str,
    pub overflow_x: &'static str,
    pub overflow_y: &'static str,
    pub bg_argb: u32,
    pub color_argb: u32,
    pub font_size: f32,
    pub font_weight: u16,
    pub line_height: f32,
    pub opacity: f32,
    pub z_index: i32,
    pub radius: [f32; 4],
    pub border_widths: [f32; 4],
    pub padding: [f32; 4],
    pub margin: [f32; 4],
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TreeNodeDto {
    pub id: u32,
    pub parent_id: Option<u32>,
    pub tag: &'static str,
    pub view_kind: &'static str,
    pub classes: Vec<String>,
    pub text: Option<String>,
    pub image_src: Option<String>,
    pub custom_type_id: u32,
    pub custom_payload: Option<String>,
    pub floats_count: usize,
    pub handlers: Vec<&'static str>,
    pub frame: FrameDto,
    pub world_frame: FrameDto,
    pub scroll: [f32; 2],
    pub scrollable: bool,
    pub computed: ComputedSummaryDto,
    pub inline_styles: Vec<InlineStyleDto>,
    pub children: Vec<TreeNodeDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScrollContainerDto {
    pub node_id: u32,
    pub bounds: FrameDto,
    pub scroll_x: f32,
    pub scroll_y: f32,
    pub content_w: f32,
    pub content_h: f32,
    pub max_scroll_x: f32,
    pub max_scroll_y: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StudioSnapshotDto {
    pub header: Option<HeaderDto>,
    pub viewport: ViewportDto,
    pub stats: StatsDto,
    pub root_bg_argb: u32,
    pub root_scroll: [f32; 2],
    pub scroll_containers: Vec<ScrollContainerDto>,
    pub css: String,
    pub tree: Vec<TreeNodeDto>,
    pub paint: Vec<PaintRecordDto>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_and_transform_dtos_sanitize_non_finite_values() {
        let f = FrameDto::from(Frame {
            x: f32::NAN,
            y: 4.0,
            w: f32::INFINITY,
            h: 20.0,
        });
        assert_eq!((f.x, f.y, f.w, f.h), (0.0, 4.0, 0.0, 20.0));

        let t = TransformDto::from(Transform2D::IDENTITY);
        assert!(t.is_identity);
        assert_eq!((t.a, t.d, t.tx, t.ty), (1.0, 1.0, 0.0, 0.0));
    }

    #[test]
    fn paint_content_serializes_with_camel_case_kind_tag() {
        let content = PaintContentDto::TabBar {
            payload: r#"{"tabs":3}"#.to_owned(),
        };
        let v = serde_json::to_value(&content).expect("serialize");
        assert_eq!(v["kind"], "tabBar");
        assert_eq!(v["payload"], r#"{"tabs":3}"#);

        let swift = PaintContentDto::SwiftUi {
            payload: "x".to_owned(),
        };
        assert_eq!(serde_json::to_value(&swift).unwrap()["kind"], "swiftUi");
    }
}
