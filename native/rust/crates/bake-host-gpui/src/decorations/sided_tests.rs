use super::*;

fn card(w: f32, h: f32) -> SidedBox {
    SidedBox {
        w,
        h,
        corners: [[40., 30.], [6., 6.], [0., 0.], [24., 24.]],
        widths: [3., 1., 0., 12.],
        colors: [0xFFE1_1D48, 0x8016_A34A, 0, 0xFF25_63EB],
        background: 0x80F5_9E0B,
        padding_clip: false,
    }
}

/// Rounding of the position in a piece, and of a translucent color.
fn near(a: &image::Rgba<u8>, b: &image::Rgba<u8>) -> bool {
    a.0.iter().zip(b.0).all(|(a, b)| a.abs_diff(b) <= 2)
}

#[test]
fn the_pieces_of_a_large_box_are_the_box() {
    for sub in [[0, 0], [1, 2]] {
        for (w, h) in [(1300., 200.), (200., 1300.), (30., 1300.)] {
            let shape = card(w, h);
            let scale = 2.;
            let full = [w as u32 * 2 + 1, h as u32 * 2 + 1];
            let whole = raster(&shape, sub, full, [0, 0, full[0], full[1]], scale)
                .expect("setup failed: no bitmap");
            let (pieces, [mx, my, mw, mh]) = frame_pieces(&shape, full, scale);
            assert!(pieces.len() >= 4, "setup failed: {} pieces", pieces.len());
            let mut covered = vec![0; (full[0] * full[1]) as usize];
            for piece @ [x, y, w, h] in pieces {
                assert!(w <= PIECE_LENGTH && h <= PIECE_LENGTH);
                let image = raster(&shape, sub, full, piece, scale).expect("a piece");
                for (px, py, pixel) in image.enumerate_pixels() {
                    let expected = whole.get_pixel(x + px, y + py);
                    assert!(
                        near(pixel, expected),
                        "({px}, {py}) of {piece:?}: {pixel:?}, not {expected:?}"
                    );
                    covered[((y + py) * full[0] + x + px) as usize] += 1;
                }
                assert_eq!(image.dimensions(), (w, h));
            }
            for y in my..my + mh {
                for x in mx..mx + mw {
                    assert!(
                        near(
                            whole.get_pixel(x, y),
                            &image::Rgba([0x0B, 0x9E, 0xF5, 0x80])
                        ),
                        "middle"
                    );
                    covered[(y * full[0] + x) as usize] += 1;
                }
            }
            assert!(
                covered.iter().all(|&times| times == 1),
                "a gap or an overlap"
            );
        }
    }
}

/// Only measures: the time to paint every piece of one tall box.
#[test]
fn time_the_pieces_of_a_tall_box() {
    for (height, scale) in [(20_000, 1.), (20_000, 2.), (32_800, 1.)] {
        let shape = card(30., height as f32);
        let full = [30 * scale as u32, height * scale as u32];
        let (pieces, _) = frame_pieces(&shape, full, scale);
        let mut times: Vec<_> = (0..25)
            .map(|_| {
                let start = std::time::Instant::now();
                for &piece in &pieces {
                    std::hint::black_box(
                        raster(&shape, [0, 0], full, piece, scale).expect("a piece"),
                    );
                }
                start.elapsed()
            })
            .collect();
        times.sort();
        println!(
            "scale {scale}, {height} px: {} pieces, median {:?}, fastest {:?}, slowest {:?}",
            pieces.len(),
            times[12],
            times[0],
            times[24]
        );
    }
}

/// Only measures: the time to paint an ordinary box, 1,000 times a round.
#[test]
fn time_an_ordinary_box() {
    println!();
    for scale in [1., 2.] {
        let shape = card(200., 120.);
        let full = [200 * scale as u32, 120 * scale as u32];
        // Cut only when it is too large for one bitmap.
        let pieces = [[0, 0, full[0], full[1]]];
        let mut times: Vec<_> = (0..25)
            .map(|_| {
                let start = std::time::Instant::now();
                for _ in 0..1000 {
                    for &piece in &pieces {
                        std::hint::black_box(
                            raster(&shape, [0, 0], full, piece, scale).expect("a piece"),
                        );
                    }
                }
                start.elapsed()
            })
            .collect();
        times.sort();
        println!("ordinary, scale {scale}: {} pieces, median {:?}, fastest {:?}, slowest {:?}", pieces.len(), times[12], times[0], times[24]);
    }
}
