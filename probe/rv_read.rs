//! rv_read <file> <sheet|resolver> <times>: reads a stylesheet. Counted with cachegrind at two values of <times>.
use bake_css::{ColorScheme, MediaEnvironment, StyleResolver, StyleSheet};
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (css, n) = (std::fs::read_to_string(&a[1]).unwrap(), a[3].parse::<usize>().unwrap());
    let env = || MediaEnvironment::new(ColorScheme::Light, 400.0, 800.0);
    let sheet = StyleSheet::new(&css);
    std::hint::black_box(StyleResolver::new(&[&sheet], env()));
    for _ in 0..n {
        if a[2] == "sheet" {
            let sheet = StyleSheet::new(&css);
            std::hint::black_box(StyleResolver::new(&[&sheet], env()));
        } else {
            std::hint::black_box(StyleResolver::new(&[&sheet], env()));
        }
    }
}
