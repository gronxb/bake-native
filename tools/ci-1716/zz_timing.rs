//! Time to parse a large stylesheet and to build its resolver. Arguments: real stylesheets.
use bake_css::{ColorScheme, MediaEnvironment, StyleResolver, StyleSheet};
use std::{fmt::Write, hint::black_box, time::Instant};
fn main() {
    let mut big = String::from(":root{--c0:red} .group:hover{--g:.5}");
    for i in 0..2000 {
        let _ = write!(big, ".p-{i}{{padding:{i}px;margin:{i}px}} .bg-{i}{{background-color:var(--c{});opacity:calc({}/100)}} \
            .hover\\:o-{i}:hover{{opacity:.{}}} .group:hover .gh-{i}{{transform:translateX({i}px)}} .t-{i}{{--tw-x:{i}px;transform:translate(var(--tw-x),var(--tw-y))}}",
            i % 50, i % 100, i % 9 + 1);
    }
    let mut sheets = vec![("synthetic 10000 rules".to_string(), big)];
    for f in std::env::args().skip(1) { let css = std::fs::read_to_string(&f).unwrap(); sheets.push((f.rsplit(['/', '\\']).next().unwrap().to_string(), css)); }
    for (name, css) in &sheets {
        let (mut parse, mut build) = (vec![], vec![]);
        let begin = Instant::now();
        while begin.elapsed().as_secs_f64() < 1.5 {
            let t = Instant::now(); let sheet = StyleSheet::new(css); parse.push(t.elapsed().as_secs_f64() * 1e3);
            let t = Instant::now(); black_box(StyleResolver::new(&[&sheet], MediaEnvironment::new(ColorScheme::Light, 400., 800.))); build.push(t.elapsed().as_secs_f64() * 1e3);
        }
        for v in [&mut parse, &mut build] { v.sort_by(f64::total_cmp); }
        let p = |v: &[f64], q: f64| v[(v.len() as f64 * q) as usize];
        println!("TIME | {name} | {:.4} | {:.4} | {}", p(&parse, 0.5), p(&build, 0.5), parse.len());
    }
}
