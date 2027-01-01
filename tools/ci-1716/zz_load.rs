//! One kind of work, `n` times, for an instruction counter. Arguments: mode, count, sheet (a path or `synthetic`).
use bake_css::{ColorScheme, MediaEnvironment, StyleResolver, StyleSheet};
use std::{fmt::Write, hint::black_box};
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let n: usize = args[2].parse().unwrap();
    let css = if args[3] == "synthetic" { synthetic() } else { std::fs::read_to_string(&args[3]).unwrap() };
    let environment = || MediaEnvironment::new(ColorScheme::Light, 400., 800.);
    match args[1].as_str() {
        "parse" => for _ in 0..n { black_box(StyleSheet::new(&css)); },
        "resolver" => { let sheet = StyleSheet::new(&css); for _ in 0..n { black_box(StyleResolver::new(&[&sheet], environment())); } }
        #[cfg(keys)]
        "resolver+keys" => { let sheet = StyleSheet::new(&css); for _ in 0..n {
            let r = StyleResolver::new(&[&sheet], environment());
            black_box(r.invalidation().state_may_change_layer(keys::Plain));
            black_box(r);
        } }
        mode => panic!("{mode}"),
    }
}
fn synthetic() -> String {
    let mut big = String::from(":root{--c0:red} .group:hover{--g:.5}");
    for i in 0..2000 {
        let _ = write!(big, ".p-{i}{{padding:{i}px;margin:{i}px}} .bg-{i}{{background-color:var(--c{});opacity:calc({}/100)}} \
            .hover\\:o-{i}:hover{{opacity:.{}}} .group:hover .gh-{i}{{transform:translateX({i}px)}} .t-{i}{{--tw-x:{i}px;transform:translate(var(--tw-x),var(--tw-y))}}",
            i % 50, i % 100, i % 9 + 1);
    }
    big
}
#[cfg(keys)]
mod keys {
    use bake_css::{CssElement, Side};
    use std::borrow::Cow;
    /// An element without class or attribute, as a plain wrapper is.
    #[derive(Clone)]
    pub struct Plain;
    impl CssElement for Plain {
        fn tag(&self) -> &str { "view" }
        fn id(&self) -> Option<&str> { None }
        fn classes(&self) -> &[String] { &[] }
        fn attribute(&self, _: &str) -> Option<Cow<'_, str>> { None }
        fn parent(&self) -> Option<Self> { None }
        fn previous_sibling(&self) -> Option<Self> { None }
        fn next_sibling(&self) -> Option<Self> { None }
        fn siblings(&self, _: Side) -> impl Iterator<Item = Self> { std::iter::empty() }
        fn children(&self) -> impl Iterator<Item = Self> { std::iter::empty() }
    }
}
