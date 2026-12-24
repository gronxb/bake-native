//! Writes the binary form of many computed styles to a file, to compare two versions of the crate
//! byte by byte: `cargo run -p bake-css --example border_bytes -- <file>`.

#[path = "../tests/support/mod.rs"]
mod support;

use bake_css::*;
use support::*;

const STYLES: [&str; 11] =
    ["", "none", "hidden", "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset"];
const WIDTHS: [&str; 12] =
    ["", "0", "1px", "4px", "0.3px", "1.7px", "0.5em", "thin", "medium", "thick", "initial", "inherit"];

fn main() {
    let path = std::env::args().nth(1).expect("the file to write");
    let (mut out, mut styles) = (Vec::new(), 0u32);
    let mut add = |r: &Rendered| {
        for s in r.all_styles() {
            let bytes = s.to_binary();
            out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            out.extend_from_slice(&bytes);
            styles += 1;
        }
    };

    // The stylesheets of the golden test, broken in 150 ways. First, because they switch the system colors.
    for css in mutation_corpus() {
        add(&Rendered::new_webkit(&[&css], env(ColorScheme::Dark), reference_app()));
    }

    // Every style with every width, on all sides, on one side and through a shorthand.
    for scale in [0.0, 1.0, 1.5, 3.0] {
        let mut env = env_test();
        env.line_width_scale = scale;
        for style in STYLES {
            for width in WIDTHS {
                let decl = |name: &str, value: &str| if value.is_empty() { String::new() } else { format!("{name}: {value};") };
                for css in [
                    format!("{}{}", decl("border-width", width), decl("border-style", style)),
                    format!("border: 2px solid red; {}{}", decl("border-left-width", width), decl("border-top-style", style)),
                    format!("border: {width} {style}; border-right: {style}"),
                    format!("{}{}", decl("outline-width", width), decl("outline-style", style)),
                ] {
                    let sheet = format!(".p {{ border: 5px dashed; outline: 6px solid }} .a {{ {css} }}");
                    add(&Rendered::new(&[&sheet], env.clone(), n("div").cls("p").kids(vec![n("div").cls("a"), n("bake-view").cls("a")])));
                }
            }
        }
    }

    std::fs::write(&path, &out).expect("write");
    println!("{styles} styles, {} bytes", out.len());
}
