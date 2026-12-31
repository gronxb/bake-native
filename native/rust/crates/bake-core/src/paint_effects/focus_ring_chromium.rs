//! Chromium's focus ring in pixels, for the tests of every painter of the ring (`bake-host-gpui` includes this file
//! too). `focus_ring_chromium.txt` is the output of `node tests/e2e/parity5/focus-ring-probe.ts`.

/// The side of the box that the probe draws the ring around, in CSS px.
pub const BOX: f32 = 32.0;

/// One box of the probe.
pub struct Case {
    pub name: &'static str,
    pub scale: f32,
    pub radius: f32,
    pub border: f32,
    /// `outline-offset`, in CSS px.
    pub offset: f32,
    /// Device px from the top left corner of the box, and the premultiplied color (0-255) of that pixel.
    pub pixels: Vec<(i32, i32, [f32; 4])>,
}

impl Case {
    /// The largest difference in a channel from what a painter draws.
    pub fn difference(&self, drawn: impl Fn(i32, i32) -> [f32; 4]) -> f32 {
        let of_pixel = |&(x, y, want): &(i32, i32, [f32; 4])| {
            let got = drawn(x, y);
            (0..4).map(|i| (got[i] - want[i]).abs()).fold(0.0, f32::max)
        };
        self.pixels.iter().map(of_pixel).fold(0.0, f32::max)
    }
}

/// The colors of a line of the file: `edge 3*00000000 1*ffffffff ...`, as `count*rrggbbaa`.
fn colors(line: &str) -> Vec<[f32; 4]> {
    let mut out = Vec::new();
    for run in line.split_whitespace().skip(1) {
        let (count, color) = run.split_once('*').expect("count*color");
        let color = u32::from_str_radix(color, 16).expect("a color");
        let [r, g, b, a] = color.to_be_bytes().map(f32::from);
        let pixel = [r * a / 255.0, g * a / 255.0, b * a / 255.0, a];
        out.extend(std::iter::repeat_n(pixel, count.parse().expect("a count")));
    }
    out
}

pub fn cases() -> Vec<Case> {
    let lines: Vec<&'static str> = include_str!("focus_ring_chromium.txt").lines().collect();
    lines
        .chunks_exact(3)
        .map(|case| {
            // `1.25 radius 8 border 0`, or `1.25 radius 8 border 0 offset 2`
            let words: Vec<&str> = case[0].split(' ').collect();
            let number = |i: usize| words[i].parse::<f32>().expect("a number");
            let scale = number(0);
            let offset = if words.len() > 5 { number(6) } else { 0.0 };
            let first = |css: f32| (css * scale).floor() as i32;
            let middle = first(BOX / 2.0);
            let edge = (first(-5.0 - offset)..).zip(colors(case[1])).map(|(y, color)| (middle, y, color));
            let corner = (first(-3.0 - offset)..).zip(colors(case[2])).map(|(d, color)| (d, d, color));
            Case {
                name: case[0],
                scale,
                radius: number(2).min(BOX / 2.0),
                border: number(4),
                offset,
                pixels: edge.chain(corner).collect(),
            }
        })
        .collect()
}
