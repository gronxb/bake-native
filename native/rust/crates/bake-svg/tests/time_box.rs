//! Only measures: the time to paint an ordinary rounded box, as every host does, 1,000 times a
//! round. The box without rounded corners is measured too.
use bake_svg::{BoxCanvas, Transform, paint_plain_box};

#[test]
fn time_a_plain_box() {
    println!();
    for (name, radii) in [("rounded", [12.0, 12.0, 24.0, 6.0]), ("square", [0.0; 4])] {
        for scale in [1u32, 2] {
            let (w, h) = (200 * scale, 120 * scale);
            let paint = || {
                let mut canvas = BoxCanvas::new(w, h, Transform::scale(f64::from(scale), f64::from(scale)), (0, 0)).unwrap();
                paint_plain_box(&mut canvas, 200.0, 120.0, radii, [1.0; 4], 0x2563_EBFF, 0xF59E_0BFF);
                canvas.finish()
            };
            assert!(paint().data.iter().any(|&v| v > 0), "setup failed: nothing painted");
            let mut times: Vec<_> = (0..25)
                .map(|_| {
                    let start = std::time::Instant::now();
                    for _ in 0..1000 {
                        std::hint::black_box(paint());
                    }
                    start.elapsed()
                })
                .collect();
            times.sort();
            println!("plain box {name}, scale {scale}: median {:?}, fastest {:?}, slowest {:?}", times[12], times[0], times[24]);
        }
    }
}
