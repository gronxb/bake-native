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

/// Only measures: how far the pieces are from the whole box. Colors are compared premultiplied.
#[test]
fn measure_the_edges_of_the_pieces() {
    let premultiplied = |p: &image::Rgba<u8>| -> [i32; 4] {
        let [b, g, r, a] = p.0.map(i32::from);
        [b, g, r, 255].map(|v| (v * a + 127) / 255)
    };
    for sub in [[0, 0], [1, 2]] {
        for (w, h) in [(1300., 200.), (200., 1300.), (30., 1300.)] {
            let shape = card(w, h);
            let full = [w as u32 * 2 + 1, h as u32 * 2 + 1];
            let whole = raster(&shape, sub, full, [0, 0, full[0], full[1]], 2.).expect("whole");
            let at = |x: u32, y: u32| premultiplied(whole.get_pixel(x, y));
            for piece @ [x, y, ..] in frame_pieces(&shape, full, 2.).0 {
                let image = raster(&shape, sub, full, piece, 2.).expect("a piece");
                // [difference, x, y] of each pixel that is more than 2 off.
                let mut found: Vec<([i32; 3], [i32; 4], [i32; 4])> = Vec::new();
                let mut flat = 0;
                for (px, py, pixel) in image.enumerate_pixels() {
                    let (x, y) = (x + px, y + py);
                    let (ours, all) = (premultiplied(pixel), at(x, y));
                    let far = (0..4).map(|c| (ours[c] - all[c]).abs()).max().unwrap();
                    if far <= 2 {
                        continue;
                    }
                    found.push(([far, x as i32, y as i32], ours, all));
                    // Not on an edge: the pixel and the eight around it are the same in the box.
                    let (x1, y1) = ((x + 1).min(full[0] - 1), (y + 1).min(full[1] - 1));
                    let around =
                        (y.max(1) - 1..=y1).flat_map(|y| (x.max(1) - 1..=x1).map(move |x| (x, y)));
                    flat += usize::from(around.into_iter().all(|(x, y)| at(x, y) == all));
                }
                found.sort_by_key(|(place, ..)| std::cmp::Reverse(*place));
                let alpha = found.iter().map(|(_, a, b)| (a[3] - b[3]).abs()).max();
                println!(
                    "{w} x {h} {sub:?} {piece:?}: {} off, {flat} not on an edge, alpha by {}, worst {:?}",
                    found.len(),
                    alpha.unwrap_or(0),
                    &found[..found.len().min(3)]
                );
            }
        }
    }
}
