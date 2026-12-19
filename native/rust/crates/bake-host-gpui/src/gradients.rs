//! Thin GPUI BGRA8 adapter over `bake_core::paint_effects`'s shared CSS gradient rasterizer.
use bake_css::BackgroundStyle;

pub(crate) fn needs_image(bg: &BackgroundStyle) -> bool {
    bake_core::paint_effects::needs_gradient_image(bg)
}

#[cfg(test)]
pub(crate) fn raster(bg: &BackgroundStyle, width: u32, height: u32, scale: f32) -> image::RgbaImage {
    raster_with_insets(bg, width, height, scale, [0.0; 4])
}

/// Rasterize `bg`'s CSS gradient (respecting `background-size`, `background-position`, and
/// `background-repeat`) into straight BGRA8 for GPUI's `RenderImage`, positioning the tile inside
/// the padding-box inset by `origin_insets = [top, right, bottom, left]` in logical CSS px.
pub(crate) fn raster_with_insets(
    bg: &BackgroundStyle,
    width: u32,
    height: u32,
    scale: f32,
    origin_insets: [f32; 4],
) -> image::RgbaImage {
    let w_css = if scale > 0.0 { width as f32 / scale } else { 0.0 };
    let h_css = if scale > 0.0 { height as f32 / scale } else { 0.0 };
    let [it, ir, ib, il] = origin_insets.map(|v| v.max(0.0));
    let pos_area = (il, it, (w_css - il - ir).max(0.0), (h_css - it - ib).max(0.0));
    let mut rgba = bake_core::paint_effects::raster_gradient_layer_straight_rgba(
        bg, width, height, scale, pos_area,
    );
    for px in rgba.chunks_exact_mut(4) {
        px.swap(0, 2); // straight RGBA8 -> straight BGRA8 for GPUI
    }
    image::RgbaImage::from_raw(width, height, rgba)
        .expect("gradient buffer matches width * height * 4")
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_css::{
        ConicGradient, GradientDirection, GradientStop, Length, LinearGradient, RadialGradient,
        RadialShape, RadialSize, Rare, Rgba,
    };

    fn stop(color: Rgba) -> GradientStop {
        GradientStop {
            color,
            position: None,
        }
    }

    #[test]
    fn linear_stops_interpolate_alpha_without_darkening_the_middle_color() {
        let mut bg = Rare::<BackgroundStyle>::new();
        let red = Rgba {
            r: 1.0,
            ..Rgba::BLACK
        };
        bg.write().background_gradient = Some(LinearGradient {
            direction: GradientDirection::Angle(90.0),
            stops: vec![stop(Rgba::TRANSPARENT), stop(red), stop(Rgba::BLACK)],
        });
        let row = raster(&bg, 5, 1, 1.0);
        assert_eq!(row[(0, 0)].0, [0, 0, 255, 51]);
        assert_eq!(row[(2, 0)].0, [0, 0, 255, 255]);
        assert_eq!(row[(4, 0)].0, [0, 0, 51, 255]);
    }

    #[test]
    fn ellipse_uses_both_radii_and_conic_angles_run_clockwise_from_the_top() {
        let center = (Length::Percent(50.0), Length::Percent(50.0));
        let stops = vec![stop(Rgba::BLACK), stop(Rgba::WHITE)];
        let mut bg = Rare::<BackgroundStyle>::new();
        bg.write().background_radial = Some(RadialGradient {
            shape: RadialShape::Ellipse,
            size: RadialSize::ClosestSide,
            center,
            stops: stops.clone(),
        });
        let ellipse = raster(&bg, 9, 3, 1.0);
        assert_eq!(ellipse[(4, 1)].0, [0, 0, 0, 255]);
        assert_eq!(ellipse[(7, 1)].0, [170, 170, 170, 255]);
        assert_eq!(ellipse[(4, 2)], ellipse[(7, 1)]);
        bg.write().background_radial = None;
        bg.write().background_conic = Some(ConicGradient {
            center,
            stops,
            from: 90.0,
        });
        let turn = raster(&bg, 3, 3, 1.0);
        assert_eq!(
            [(2, 1), (1, 2), (0, 1), (1, 0)].map(|p| turn[p].0[0]),
            [0, 64, 128, 191]
        );
    }
}
