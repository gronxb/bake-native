//! The rastered focus ring (iOS and Android) against Chromium's pixels.

use bake_css::{EffectsStyle, Rare};

use super::focus_ring_chromium::{BOX, cases};
use super::{BoxEffectSpec, effects_outsets_for_spec, raster_box_effects_premul_rgba};

fn focused(radius: f32, border: f32, offset: f32) -> BoxEffectSpec {
    let mut css_effects = Rare::<EffectsStyle>::new();
    css_effects.write().outline_offset = offset.into();
    BoxEffectSpec {
        w: BOX,
        h: BOX,
        radii: [radius; 4],
        border_widths: [border; 4],
        border_color: 0,
        bg_argb: 0,
        text_color_argb: 0xFF00_0000,
        background_clip: 0,
        css_background: Rare::new(),
        css_effects,
        children: Vec::new(),
        clip_children: false,
        ua_focus_ring: true,
    }
}

#[test]
fn the_rastered_focus_ring_has_chromiums_pixels() {
    let cases = cases();
    assert_eq!(cases.len(), 132, "6 scales, 8 boxes without and 14 with an `outline-offset`");
    let wrong: Vec<String> = cases
        .iter()
        .filter_map(|case| {
            let spec = focused(case.radius, case.border, case.offset);
            let [top, .., left] = effects_outsets_for_spec(&spec, case.scale);
            let (left, top) = ((left * case.scale).round() as i32, (top * case.scale).round() as i32);
            let bitmap = raster_box_effects_premul_rgba(&spec, case.scale).expect("a ring");
            let off = case.difference(|x, y| {
                let (x, y) = (x + left, y + top);
                if x < 0 || y < 0 || x >= bitmap.width as i32 || y >= bitmap.height as i32 {
                    return [0.0; 4];
                }
                let i = (y as usize * bitmap.width as usize + x as usize) * 4;
                std::array::from_fn(|channel| f32::from(bitmap.premul_rgba[i + channel]))
            });
            // Chromium's screenshot is not premultiplied, so a translucent pixel is up to 2 off by rounding.
            (off > 2.0).then(|| format!("{}: {off:.0}", case.name))
        })
        .collect();
    assert!(wrong.is_empty(), "largest difference in a channel:\n{}", wrong.join("\n"));
}
