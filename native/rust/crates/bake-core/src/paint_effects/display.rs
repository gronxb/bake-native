//! Borrow and decode the paint arena without retaining a second copy.
use crate::style::{GradientSpec, ShadowSpec};
use crate::tags::{VIEW_KIND_CUSTOM, VIEW_KIND_IMAGE, VIEW_KIND_SVG, VIEW_KIND_VIDEO};
use bake_host::paint::*;

/// A validated range of whole native-endian items and its separate content.
pub struct PaintList<'a> {
    pub items: &'a [PaintItem],
    content: &'a [u32],
}

/// Decoded inline child box command (`bake_host::paint::INLINE_BOX` + optional `INLINE_BOX_BORDER`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InlineBoxCmd {
    pub xywh: [f32; 4],
    pub bg_argb: u32,
    pub border_colors: [u32; 4],
    pub border_widths: [f32; 4],
    pub border_styles: [u8; 4],
    pub radii: [f32; 4],
    pub opacity: f32,
    pub background_clip: u8,
    pub border_is_ring: bool,
}

/// Decoded positioned inline text fragment command (`bake_host::paint::INLINE_TEXT`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InlineTextCmd {
    pub xywh: [f32; 4],
    pub run: usize,
    pub rtl: bool,
    pub is_ellipsis: bool,
    pub baseline: f32,
    pub ascent: f32,
    pub descent: f32,
    pub utf8_start: usize,
    pub utf8_end: usize,
    pub utf16_start: usize,
    pub utf16_end: usize,
    /// The UTF-16 units before and after the piece that only shape it.
    pub joined_around: [usize; 2],
    pub line: u32,
}

/// Transient inputs to a single box. Never cached beside the span.
#[derive(Default)]
pub struct BoxPaint {
    pub fill: u32,
    pub colors: [u32; 4],
    pub widths: [f32; 4],
    pub styles: [u8; 4],
    pub radii: [[f32; 2]; 4],
    pub contour: Option<[[f32; 2]; 4]>,
    pub ring_color: u32,
    pub ring_width: f32,
    pub ring_radii: [f32; 4],
    pub shadow: ShadowSpec,
    pub shadow_color: u32,
    pub spread: f32,
    pub inset: bool,
    pub gradient: GradientSpec,
    pub inline_boxes: Vec<InlineBoxCmd>,
    pub inline_texts: Vec<InlineTextCmd>,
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
                CLIP_RECT | BORDER_CONTOUR => {
                    let corners = std::array::from_fn(|i| {
                        [f32::from_bits(p[2 * i]), f32::from_bits(p[2 * i + 1])]
                    });
                    if item.tag == CLIP_RECT {
                        paint.radii = corners;
                    } else {
                        paint.contour = Some(corners);
                    }
                }
                OUTER_RING => {
                    paint.ring_color = p[0];
                    paint.ring_width = f32::from_bits(p[1]);
                    paint.ring_radii = std::array::from_fn(|i| f32::from_bits(p[i + 2]));
                }
                BOX_SHADOW => {
                    paint.shadow_color = item.flags;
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
                INLINE_BOX => {
                    let (top, bottom) = unpack_width_pair(p[6]);
                    let (right, left) = unpack_width_pair(p[7]);
                    let widths = [top, right, bottom, left];
                    let style = (item.flags & 0x0F) as u8;
                    let border_colors = std::array::from_fn(|i| if widths[i] > 0.0 { p[1] } else { 0 });
                    let border_styles = std::array::from_fn(|i| if widths[i] > 0.0 { style } else { 3 });
                    paint.inline_boxes.push(InlineBoxCmd {
                        xywh: item.xywh,
                        bg_argb: p[0],
                        border_colors,
                        border_widths: widths,
                        border_styles,
                        radii: [
                            f32::from_bits(p[2]),
                            f32::from_bits(p[3]),
                            f32::from_bits(p[4]),
                            f32::from_bits(p[5]),
                        ],
                        opacity: ((item.flags >> 8) & 0xFF) as f32 / 255.0,
                        background_clip: ((item.flags >> 16) & 1) as u8,
                        border_is_ring: (item.flags & (1 << 17)) != 0,
                    });
                }
                INLINE_BOX_BORDER => {
                    if let Some(last) = paint.inline_boxes.last_mut() {
                        last.border_colors.copy_from_slice(&p[..4]);
                        last.border_widths = std::array::from_fn(|i| f32::from_bits(p[i + 4]));
                        last.border_styles = item.flags.to_le_bytes();
                    }
                }
                INLINE_TEXT => {
                    paint.inline_texts.push(InlineTextCmd {
                        xywh: item.xywh,
                        run: (item.flags & 0xFFFF) as usize,
                        rtl: (item.flags & (1 << 16)) != 0,
                        is_ellipsis: (item.flags & (1 << 17)) != 0,
                        baseline: f32::from_bits(p[0]),
                        ascent: f32::from_bits(p[1]),
                        descent: f32::from_bits(p[2]),
                        utf8_start: p[3] as usize,
                        utf8_end: p[4] as usize,
                        utf16_start: p[5] as usize,
                        utf16_end: p[6] as usize,
                        joined_around: [(item.flags >> 18) & 0x7F, item.flags >> 25].map(|units| units as usize),
                        line: p[7],
                    });
                }
                // Text, image and native child references live in the ordered
                // link slots. They are dispatched by the scene visitor.
                _ => {}
            }
        }
        Some(paint)
    }
}

impl BoxPaint {
    pub fn outer_radii(&self, border_is_ring: bool) -> [f32; 4] {
        if border_is_ring {
            self.contour.unwrap_or_default().map(|[x, y]| x.min(y))
        } else {
            self.ring_radii
        }
    }

    pub fn backdrop(
        &self,
        parent: super::replay::PaintBackdrop,
        opacity: f32,
        kind: u32,
        background: &bake_css::BackgroundStyle,
        image: bool,
    ) -> (super::replay::PaintBackdrop, bool) {
        let non_solid = self.gradient.is_active()
            || super::needs_gradient_image(background)
            || image
            || matches!(
                kind,
                VIEW_KIND_IMAGE | VIEW_KIND_SVG | VIEW_KIND_VIDEO | VIEW_KIND_CUSTOM
            );
        parent.child(self.fill, opacity, non_solid)
    }

    pub fn apply_effects(&self, effects: &mut bake_css::Rare<bake_css::EffectsStyle>, blur: f32) {
        if blur > 0. && effects.filter.is_empty() {
            effects
                .write()
                .filter
                .push(bake_css::CssFilterOp::Blur(blur.into()));
        }
        if self.inset && effects.box_shadow.is_empty() {
            let [alpha, r, g, b] = self.shadow_color.to_be_bytes().map(|v| f64::from(v) / 255.);
            effects.write().box_shadow.push(bake_css::CssShadow {
                color: bake_css::Rgba::new(r, g, b, alpha),
                x: self.shadow.offset_x.into(),
                y: self.shadow.offset_y.into(),
                blur: self.shadow.radius.into(),
                spread: self.spread.into(),
                inset: true,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shadow_and_contour_survive_an_unknown_item() {
        let items = [
            PaintItem {
                tag: BOX_SHADOW,
                flags: 0x40808080,
                ..Default::default()
            },
            PaintItem {
                tag: 99,
                ..Default::default()
            },
            PaintItem {
                tag: BORDER_CONTOUR,
                payload: [2., 8., 3., 4., 5., 6., 7., 8.].map(f32::to_bits),
                ..Default::default()
            },
        ];
        let paint = PaintList {
            items: &items,
            content: &[],
        }
        .box_paint()
        .unwrap();
        assert_eq!(paint.shadow_color, 0x40808080);
        assert_eq!(paint.contour.unwrap()[0], [2., 8.]);
    }

    #[test]
    fn inline_box_split_borders_and_inline_text_items_round_trip_exact_geometry() {
        let items = [
            PaintItem {
                tag: INLINE_BOX,
                flags: (255 << 8) | (0b1111 << 4) | (1 << 18),
                xywh: [12.5, 4.0, 48.0, 22.0],
                payload: [
                    0xffff_f3b0,
                    0xffff_0000,
                    6.0f32.to_bits(),
                    6.0f32.to_bits(),
                    6.0f32.to_bits(),
                    6.0f32.to_bits(),
                    pack_width_pair(1.0, 1.0),
                    pack_width_pair(1.5, 0.5),
                ],
                ..Default::default()
            },
            PaintItem {
                tag: INLINE_BOX_BORDER,
                flags: u32::from_le_bytes([0, 1, 2, 0]),
                xywh: [12.5, 4.0, 48.0, 22.0],
                payload: [
                    0xffff_0000,
                    0xff00_ff00,
                    0xff00_00ff,
                    0xffff_8800,
                    1.0f32.to_bits(),
                    1.5f32.to_bits(),
                    1.0f32.to_bits(),
                    0.5f32.to_bits(),
                ],
                ..Default::default()
            },
            PaintItem {
                tag: INLINE_TEXT,
                flags: 2 | (1 << 16) | (1 << 17),
                xywh: [18.5, 6.0, 36.0, 18.0],
                payload: [
                    20.0f32.to_bits(),
                    14.0f32.to_bits(),
                    4.0f32.to_bits(),
                    0,
                    9,
                    0,
                    5,
                    1,
                ],
                ..Default::default()
            },
        ];
        let paint = PaintList { items: &items, content: &[] }.box_paint().unwrap();
        assert_eq!(paint.inline_boxes.len(), 1);
        assert_eq!(paint.inline_boxes[0].border_widths, [1.0, 1.5, 1.0, 0.5]);
        assert_eq!(
            paint.inline_boxes[0].border_colors,
            [0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800]
        );
        assert_eq!(paint.inline_boxes[0].border_styles, [0, 1, 2, 0]);
        assert_eq!(paint.inline_boxes[0].radii, [6.0; 4]);
        assert_eq!(paint.inline_boxes[0].bg_argb, 0xffff_f3b0);
        assert_eq!(paint.inline_texts.len(), 1);
        assert_eq!(paint.inline_texts[0].run, 2);
        assert!(paint.inline_texts[0].rtl);
        assert!(paint.inline_texts[0].is_ellipsis);
        assert_eq!(paint.inline_texts[0].baseline, 20.0);
        assert_eq!((paint.inline_texts[0].utf8_start, paint.inline_texts[0].utf8_end), (0, 9));
        assert_eq!((paint.inline_texts[0].utf16_start, paint.inline_texts[0].utf16_end), (0, 5));
    }
}
