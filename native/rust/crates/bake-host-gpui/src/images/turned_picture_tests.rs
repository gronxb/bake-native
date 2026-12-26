//! Which turned pictures the cache keeps apart, and how many it holds during a turn.

use std::collections::{HashMap, HashSet};

use bake_core::style::Transform2D;
use gpui::ImageId;

use super::{SvgImageCache, TRANSFORMED_PICTURES};
use crate::pictures::UNUSED_BYTES;

const SVG: &str = r##"<svg viewBox="0 0 24 24"><path d="M0 0h24v12H0z" fill="#f00"/></svg>"##;
const BLACK: u32 = 0xFF00_0000;

/// From the pixels of a square source of `source` a side, shown at `shown` device pixels.
fn turned(source: f32, shown: f32, degrees: f32) -> Transform2D {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let scale = shown / source;
    Transform2D {
        a: cos * scale,
        b: sin * scale,
        c: -sin * scale,
        d: cos * scale,
        tx: 0.0,
        ty: 0.0,
    }
}

/// All of them get the same small output, so only the matrix can tell two pictures apart.
fn picture(cache: &mut SvgImageCache, pixels: &[u8], source: u32, matrix: Transform2D) -> ImageId {
    let name = source.to_string();
    let image = cache.get_or_transform_raster(&name, pixels, source, source, 8, 8, matrix);
    image.expect("a picture").id
}

#[test]
fn an_image_at_178_and_at_182_degrees_is_two_pictures() {
    let mut cache = SvgImageCache::default();
    let pixels = [255; 24 * 24 * 4];
    let [left, right] =
        [178.0, 182.0].map(|turn| picture(&mut cache, &pixels, 24, turned(24.0, 24.0, turn)));
    assert_ne!(left, right);
}

#[test]
fn an_svg_at_178_and_at_182_degrees_is_two_pictures() {
    let mut cache = SvgImageCache::default();
    let [left, right] = [178.0, 182.0].map(|turn| {
        let matrix = Some(turned(24.0, 24.0, turn));
        let image = cache.get_or_rasterize_transformed(SVG, 24.0, 24.0, 25, 25, matrix, BLACK);
        image.expect("a picture").id
    });
    assert_ne!(left, right);
}

/// Half degrees, mirrored and not, each once more with a turn too small to see.
#[test]
fn matrices_that_share_a_picture_place_every_corner_within_a_64th_of_a_pixel() {
    let pixels = vec![0; 4000 * 4000 * 4];
    for (source, shown) in [(4000_u32, 48.0), (1600, 200.0), (200, 200.0), (48, 24.0), (2, 8.0)] {
        let mut cache = SvgImageCache::default();
        let mut first: HashMap<ImageId, Transform2D> = HashMap::new();
        for step in 0..720 {
            for (mirror, jitter) in [(1.0, 0.0), (-1.0, 0.0), (1.0, 0.0001)] {
                let mut matrix = turned(source as f32, shown, step as f32 * 0.5 + jitter);
                matrix.a *= mirror;
                matrix.b *= mirror;
                let id = picture(&mut cache, &pixels, source, matrix);
                assert_eq!(id, picture(&mut cache, &pixels, source, matrix), "the same matrix");
                let other = *first.entry(id).or_insert(matrix);
                let apart = [
                    matrix.a - other.a,
                    matrix.b - other.b,
                    matrix.c - other.c,
                    matrix.d - other.d,
                ]
                .map(|entry| f64::from(entry.abs()) * f64::from(source) / 2.0);
                assert!(
                    apart.iter().all(|px| *px <= 1.0 / 64.0),
                    "{source} px at {shown}: step {step}, mirror {mirror} is {apart:?} px away from \
                     the matrix its picture was made for"
                );
            }
        }
    }
}

#[test]
fn a_large_picture_shown_small_turns_in_as_many_steps_as_a_small_one() {
    let pixels = vec![0; 4000 * 4000 * 4];
    let steps = [4000_u32, 48].map(|source| {
        let mut cache = SvgImageCache::default();
        let turn = (0..720).map(|step| turned(source as f32, 48.0, step as f32 * 0.5));
        let made: HashSet<_> =
            turn.map(|matrix| picture(&mut cache, &pixels, source, matrix)).collect();
        made.len()
    });
    assert_eq!(steps, [720, 720]);
}

/// 200 CSS pixels at scale 1, where the count is the limit, and at scale 2, where the bytes are.
#[test]
fn a_picture_that_turns_once_stays_within_the_limits() {
    for (side, degrees) in [(200.0_f32, 1), (400.0, 2)] {
        let mut cache = SvgImageCache::default();
        let (mut frames, mut most) = (0, 0);
        for turn in (0..360).step_by(degrees) {
            cache.forget_unused();
            cache.pictures.next_frame(drop);
            // A little off the axes, where a turned picture is needed.
            let matrix = turned(2.0, side, turn as f32 + 0.1);
            let out = ((matrix.a.abs() + matrix.c.abs()) * 2.0).round() as u32;
            let image = cache.get_or_transform_raster("turning", &[255; 16], 2, 2, out, out, matrix);
            image.expect("a picture");
            frames += 1;
            let held = cache.transformed_raster.len();
            let bytes: usize =
                cache.transformed_raster.keys().map(|key| (key.1 * key.2 * 4) as usize).sum();
            // The check at the start of a frame does not count the last frame's picture, nor the
            // one that this frame makes.
            let largest = (side * side * 2.0) as usize * 4 + 4096;
            assert!(held <= TRANSFORMED_PICTURES + 1, "{held} pictures at {turn} degrees");
            assert!(bytes <= UNUSED_BYTES + 2 * largest, "{bytes} bytes at {turn} degrees");
            most = most.max(held);
        }
        assert!(most < frames, "the turn at {side} px reached no limit");
    }
}
