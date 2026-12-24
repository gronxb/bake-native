//! Only measures: the time to draw an ordinary icon, 2,000 times a round. The plain `<rect>` is
//! the control: it does not come through the code that changed.
use bake_svg::{Size, SvgElement, SvgRgba, Transform, rasterize};

#[test]
fn time_an_icon() {
    let icons = [
        ("filled", r##"<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>"##),
        ("stroked", r##"<g fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></g>"##),
        ("control", r##"<rect x="3" y="3" width="18" height="18"/>"##),
    ];
    for (name, element) in icons {
        let xml = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">{element}</svg>"##);
        let svg = SvgElement::parse(&xml).expect("an SVG");
        for px in [24, 72] {
            let scale = f64::from(px) / 24.0;
            let mut times: Vec<_> = (0..25)
                .map(|_| {
                    let start = std::time::Instant::now();
                    for _ in 0..2000 {
                        std::hint::black_box(rasterize(&svg, Size::new(24.0 * scale, 24.0 * scale), px, px, Transform::IDENTITY, SvgRgba::new(0.0, 0.0, 0.0, 1.0)));
                    }
                    start.elapsed()
                })
                .collect();
            times.sort();
            println!("icon {name}, {px} px: median {:?}, fastest {:?}, slowest {:?}", times[12], times[0], times[24]);
        }
    }
}
