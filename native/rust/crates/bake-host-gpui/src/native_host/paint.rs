//! Core writes one local span and one incoming link per retained slot. The
//! renderer borrows the words for a visit. Only subtree properties change
//! during a direct frame.
use super::{GpuiRetainedView, GpuiViewId};
use bake_core::style::{GradientSpec, ShadowSpec};
use bake_host::{ResolvedVisual, paint::*};

#[derive(Debug, Default)]
pub(super) struct SlotPaint {
    pub link: PaintItem,
    pub span: PaintSpan,
    pub words: Vec<u32>,
}

#[derive(Debug)]
pub struct LayerProperties {
    pub opacity: f32,
    pub filter_blur: f32,
    pub overflow_clip: bool,
    pub background_clip: u8,
    pub border_is_ring: bool,
}

impl From<&ResolvedVisual> for LayerProperties {
    fn from(v: &ResolvedVisual) -> Self {
        Self {
            opacity: v.opacity,
            filter_blur: v.filter_blur,
            overflow_clip: v.overflow_clip,
            background_clip: v.background_clip,
            border_is_ring: v.border_curve & 2 != 0,
        }
    }
}

impl GpuiRetainedView {
    pub fn is_flat(&self) -> bool {
        self.paint.span.flat
    }

    pub fn paint_list(&self) -> Option<PaintList<'_>> {
        PaintList::borrow(self.paint.span, &self.paint.words)
    }

    pub fn paint_link(&self) -> &PaintItem {
        &self.paint.link
    }
}

impl GpuiViewId {
    pub fn from_link(link: &PaintItem) -> Option<Self> {
        if !matches!(link.tag, TEXT | IMAGE | DRAW_VIEW) {
            return None;
        }
        let slot = join(link.payload[0], link.payload[1]);
        usize::try_from(slot).ok().map(Self)
    }
}

pub(crate) fn join(low: u32, high: u32) -> u64 {
    u64::from(low) | (u64::from(high) << 32)
}

/// A validated range of whole native-endian items and its separate content.
pub struct PaintList<'a> {
    pub items: &'a [PaintItem],
    content: &'a [u32],
}

/// Transient inputs to one GPUI box. Never cached beside the span.
#[derive(Default)]
pub struct BoxPaint {
    pub fill: u32,
    pub colors: [u32; 4],
    pub widths: [f32; 4],
    pub styles: [u8; 4],
    pub radii: [[f32; 2]; 4],
    pub shadow: ShadowSpec,
    pub spread: f32,
    pub inset: bool,
    pub gradient: GradientSpec,
}

impl<'a> PaintList<'a> {
    pub fn borrow(span: PaintSpan, words: &'a [u32]) -> Option<Self> {
        let (items, content) = span.split_ref(words)?;
        Some(Self { items, content })
    }

    /// Decode locally before publishing anything to the frame. Unknown
    /// extensions occupy one complete item just like the known commands.
    pub fn box_paint(&self) -> Option<BoxPaint> {
        let mut paint = BoxPaint::default();
        for item in self.items {
            let p = &item.payload;
            match item.tag {
                FILL => paint.fill = p[0],
                BORDER => {
                    paint.colors.copy_from_slice(&p[..4]);
                    paint.styles = item.flags.to_le_bytes();
                    paint.widths = std::array::from_fn(|i| f32::from_bits(p[i + 4]));
                }
                CLIP_RECT => {
                    paint.radii = std::array::from_fn(|i| {
                        [f32::from_bits(p[2 * i]), f32::from_bits(p[2 * i + 1])]
                    });
                }
                BOX_SHADOW => {
                    paint.shadow = ShadowSpec {
                        color_argb: p[0],
                        offset_x: f32::from_bits(p[1]),
                        offset_y: f32::from_bits(p[2]),
                        radius: f32::from_bits(p[3]) * 2.,
                        opacity: f32::from_bits(p[6]),
                        elevation: f32::from_bits(p[7]),
                    };
                    paint.spread = f32::from_bits(p[4]);
                    paint.inset = p[5] != 0;
                }
                GRADIENT => {
                    let stops = item.stops(self.content)?;
                    let g = &mut paint.gradient;
                    if stops.len() / 2 > g.stops.len() {
                        return None;
                    }
                    let dx = f32::from_bits(p[2]) - f32::from_bits(p[0]);
                    let dy = f32::from_bits(p[3]) - f32::from_bits(p[1]);
                    g.angle_deg = dx.atan2(-dy).to_degrees().rem_euclid(360.);
                    g.stop_count = (stops.len() / 2) as u8;
                    for (i, pair) in stops.chunks_exact(2).enumerate() {
                        g.stops[i] = f32::from_bits(pair[0]);
                        g.colors[i] = pair[1];
                    }
                }
                // Text, image and native child references live in the ordered
                // link slots. They are dispatched by the scene visitor.
                _ => {}
            }
        }
        Some(paint)
    }
}
