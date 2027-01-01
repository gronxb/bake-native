//! Scratch: time and answers of `fit_piece`.
use bake_core::doc::fit_piece;
use std::time::Instant;
fn w(s: &str) -> f32 { s.chars().map(|c| if c == '\u{200D}' || ('\u{300}'..='\u{36F}').contains(&c) { 0.0 } else { 7.0 }).sum() }
#[test]
fn a_times() {
    for (name, unit) in [("flags", "🇰🇷"), ("letters é", "é"), ("Korean", "가"), ("Japanese and English", "日本語 and ")] { for n in [10, 30, 500, 2000] {
        let text = unit.repeat(n);
        let mut asked = 0;
        let found = fit_piece(&text, w(&text), 100.0, 0.5, true, false, |s| { asked += 1; w(s) });
        let mut t: Vec<f64> = (0..41).map(|_| { let a = Instant::now(); for _ in 0..20 { std::hint::black_box(fit_piece(&text, 7.0 * n as f32, 100.0, 0.5, true, false, |s| 7.0 * s.len() as f32 / 8.0)); } a.elapsed().as_secs_f64() * 1e6 / 20.0 }).collect();
        t.sort_by(f64::total_cmp);
        println!("FIT {name} {n}: {:.3} us, asked {asked}, {found:?}", t[20]);
    } }
}
#[test]
fn b_dump() {
    use std::io::Write;
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("DUMP_FIT").unwrap()).unwrap());
    let mut x = 9u32;
    let mut r = |n: u32| { x ^= x << 13; x ^= x >> 17; x ^= x << 5; x % n };
    let all = ["a", "🇰🇷", "🇯", "e\u{301}", "가", "👩‍🚀", "\r\n", "\r", " ", "fi", "\u{1112}\u{1161}\u{11AB}", "\u{200B}", "漢"];
    for _ in 0..50000 {
        let text: String = (0..r(24)).map(|_| all[r(all.len() as u32) as usize]).collect();
        let (avail, one, last) = (r(200) as f32 - 5.0, r(2) == 0, r(2) == 0);
        let mut asked = vec![];
        let found = fit_piece(&text, w(&text), avail, 0.5, one, last, |s| { asked.push(s.len()); w(s) });
        writeln!(out, "{text:?} {avail} {one} {last} {found:?} {asked:?}").unwrap();
    }
}
