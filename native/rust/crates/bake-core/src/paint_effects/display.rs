//! Borrow and decode the paint arena without retaining a second copy.
use crate::style::{GradientSpec, ShadowSpec};
use crate::tags::{VIEW_KIND_CUSTOM, VIEW_KIND_IMAGE, VIEW_KIND_SVG, VIEW_KIND_VIDEO};
use bake_host::paint::*;

/// A validated range of whole native-endian items and its separate content.
pub struct PaintList<'a> {
    pub items: &'a [PaintItem],
    content: &'a [u32],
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
}
