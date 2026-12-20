//! Port of `ReferenceAppTests.swift` (7 tests; parameterized ones loop over both schemes).
//! Expected values were measured with getComputedStyle in a WKWebView (800x600) in both schemes.

use std::time::Instant;

use crate::support::*;
use bake_css::*;

const SCHEMES: [ColorScheme; 2] = [ColorScheme::Dark, ColorScheme::Light];

fn render(scheme: ColorScheme, minified: bool) -> Rendered {
    let css: Vec<&str> = if minified { vec![MINIFIED_CSS, SCOPED_544F45AA, SCOPED_24DCA57B] } else { REFERENCE_SHEETS.to_vec() };
    Rendered::new(&css, env(scheme), reference_app())
}

#[test]
fn document_chain() {
    for scheme in SCHEMES {
        let r = render(scheme, false);
        let (html, body, root) = (r.resolver.html_style(), r.resolver.body_style(), r.resolver.root_style());
        let dark = scheme == ColorScheme::Dark;
        assert_eq!(html.color_scheme, scheme);
        assert_eq!(html.color, if dark { Rgba::WHITE } else { Rgba::BLACK }); // canvastext follows :root color-scheme
        assert_eq!(html.box_sizing, CssBoxSizing::BorderBox);
        assert_eq!(html.display, CssDisplay::Block);
        assert_eq!(*html.font_family, fam(&["Times"]));
        assert_eq!(body.margin, Edges::all(px(0.0)));
        assert!(close_rgba(body.background_color, Some(if dark { rgb(35.0, 39.0, 47.0) } else { Rgba::WHITE })));
        assert!(close_c(body.color, if dark { rgb(244.0, 238.0, 232.0) } else { rgb(28.0, 32.0, 39.0) }));
        assert_eq!(
            *body.font_family,
            fam(&["Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica", "Arial", "sans-serif"])
        );
        assert_eq!(body.font_size, 16.0);
        assert_eq!(body.line_height, CssLineHeight::Factor(1.6));
        assert_eq!(body.color_scheme, scheme);
        assert_eq!(root.display, CssDisplay::Block);
        assert_eq!(root.background_color, None);
        assert!(close_c(root.color, body.color));
        assert!(close_c(r.resolver.canvas_background(), body.background_color.unwrap()));
        assert_eq!(root.custom_properties.get("--accent").map(String::as_str), Some("#ff415a")); // not overridden in light
        assert_eq!(root.custom_properties.get("--text").map(String::as_str), Some(if dark { "#f4eee8" } else { "#1c2027" }));
    }
}

#[test]
fn page() {
    for scheme in SCHEMES {
        let r = render(scheme, false);
        let st = r.app();
        assert_eq!(st.display, CssDisplay::Flex);
        assert_eq!(st.min_height, px(600.0)); // 100dvh
        assert_eq!(st.flex_direction, CssFlexDirection::Column);
        assert_eq!(st.align_items, CssAlign::Center);
        assert_eq!(st.justify_content, CssAlign::Center);
        assert!(st.row_gap == px(20.0) && st.column_gap == px(20.0));
        assert_eq!(st.padding, edges(px(48.0), px(24.0), px(48.0), px(24.0)));
        assert_eq!(st.text_align, CssTextAlign::Center);
        assert_eq!(st.box_sizing, CssBoxSizing::BorderBox);
        assert_eq!(st.line_height, CssLineHeight::Factor(1.6));
        assert!(!st.declared.contains_key("transition"));
    }
}

#[test]
fn links() {
    for scheme in SCHEMES {
        let r = render(scheme, false);
        let dark = scheme == ColorScheme::Dark;
        let t = &r.tree;
        let ul = r.at(t.find(Some("ul"), None));
        assert_eq!(ul.display, CssDisplay::Grid);
        assert_eq!(
            ul.grid.grid_template_columns,
            vec![GridTrack::RepeatAutoFit(vec![GridTrack::Minmax(
                Box::new(GridTrack::Length(px(240.0))),
                Box::new(GridTrack::Fr(1.0))
            )])]
        );
        assert!(ul.row_gap == px(12.0) && ul.column_gap == px(12.0));
        assert_eq!(ul.width, pct(100.0));
        assert_eq!(ul.max_width, px(672.0));
        assert_eq!(ul.margin, Edges::all(px(0.0)));
        assert_eq!(ul.padding, Edges::all(px(0.0))); // beats UA padding-left: 40px
        assert_eq!(ul.list_style_type, "none");
        assert_eq!(ul.text_align, CssTextAlign::Center);

        let li = r.at(t.find(Some("li"), None));
        assert_eq!(li.display, CssDisplay::ListItem);
        assert_eq!(li.list_style_type, "none");
        assert_eq!(li.text_align, CssTextAlign::Center); // match-parent

        let a = r.at(t.find(Some("a"), None));
        assert_eq!(a.display, CssDisplay::Block);
        assert_eq!(a.padding, Edges::all(px(16.0)));
        assert_eq!(a.border_width, Edges::all(1.0));
        assert_eq!(a.border_style, Edges::all("solid".to_owned()));
        let border = if dark { rgba(255.0, 255.0, 255.0, 0.1) } else { rgba(0.0, 0.0, 0.0, 0.12) };
        assert!(close_c(a.border_color.top, border) && close_c(a.border_color.left, border));
        assert_eq!(a.border_radius, Corners::all(px(14.4)));
        assert!(close_rgba(
            a.background_color,
            Some(if dark { rgba(255.0, 255.0, 255.0, 0.03) } else { rgba(0.0, 0.0, 0.0, 0.025) })
        ));
        assert!(close_c(a.color, if dark { rgb(244.0, 238.0, 232.0) } else { rgb(28.0, 32.0, 39.0) })); // --text, not --accent-text
        assert_eq!(a.text_align, CssTextAlign::Left);
        assert!(!a.text_decoration_underline && !a.underline_in_effect);
        assert_eq!(
            a.declared.get("border-top-color").map(String::as_str),
            Some(if dark { "rgba(255, 255, 255, 0.1)" } else { "rgba(0, 0, 0, 0.12)" })
        );

        let title = r.at(t.find(Some("span"), Some("link-title")));
        assert_eq!(title.display, CssDisplay::Block);
        assert!(close(title.font_size, 15.2));
        assert_eq!(title.font_weight, 600);
        assert_eq!(title.text_align, CssTextAlign::Left);

        let body = r.at(t.find(Some("span"), Some("link-body")));
        assert!(close_len(body.margin.top, 2.4));
        assert!(close_c(body.color, if dark { rgb(153.0, 161.0, 179.0) } else { rgb(92.0, 100.0, 115.0) }));
        assert!(close(body.font_size, 13.12));
        assert_eq!(body.line_height, CssLineHeight::Factor(1.4));
        assert!(close(body.used_line_height(1.2), 18.368));
    }
}

#[test]
fn heading_and_lede() {
    for scheme in SCHEMES {
        let r = render(scheme, false);
        let h1 = r.at(r.tree.find(Some("h1"), None));
        assert_eq!(h1.font_size, 48.0);
        assert_eq!(h1.font_weight, 700);
        assert_eq!(h1.margin, Edges::all(px(0.0)));
        assert_eq!(h1.line_height, CssLineHeight::Factor(1.1));
        assert!(close(h1.letter_spacing, -1.44));
        let p = r.at(r.tree.find(Some("p"), None));
        assert_eq!(p.max_width, px(544.0));
        assert_eq!(p.margin, Edges::all(px(0.0)));
        assert_eq!(p.font_size, 20.0);
        assert!(close_c(p.color, if scheme == ColorScheme::Dark { rgb(153.0, 161.0, 179.0) } else { rgb(92.0, 100.0, 115.0) }));
    }
}

#[test]
fn button_and_svg() {
    for scheme in SCHEMES {
        let r = render(scheme, false);
        let dark = scheme == ColorScheme::Dark;
        let b = r.at(r.tree.find(Some("button"), None));
        assert_eq!(b.display, CssDisplay::Block); // blockified flex item
        assert!(close(b.font_size, 13.3333)); // Chromium's control font (WebKit: 11px)
        assert_eq!(*b.font_family, fam(&["system-ui"]));
        assert!(close_c(b.color, if dark { Rgba::WHITE } else { Rgba::BLACK }));
        assert!(close_rgba(b.background_color, Some(if dark { rgb(107.0, 107.0, 107.0) } else { rgb(239.0, 239.0, 239.0) })));
        assert!(b.border_width == Edges::all(2.0) && b.border_style == Edges::all("outset".to_owned()));
        assert_eq!(b.padding, edges(px(1.0), px(6.0), px(1.0), px(6.0)));
        assert_eq!(b.text_align, CssTextAlign::Center);
        assert_eq!(b.cursor, "default");
        assert_eq!(b.box_sizing, CssBoxSizing::BorderBox);

        let svg = r.at(r.tree.find(Some("svg"), None));
        assert_eq!(svg.display, CssDisplay::Block);
        assert_eq!(svg.width, px(80.0));
        assert_eq!(svg.height, Length::Auto);
        assert_eq!(svg.svg.fill, None); // fill="none" presentation attribute
        let paths = r.tree.find_all("path");
        assert!(close_rgba(r.at(paths[0]).svg.fill, Some(if dark { rgb(244.0, 238.0, 232.0) } else { rgb(28.0, 32.0, 39.0) })));
        assert!(close_rgba(r.at(paths[1]).svg.fill, Some(rgb(255.0, 65.0, 90.0))));
    }
}

/// The Vite-minified CSS (`#ffffff1a`, unquoted `SF Mono`) gives the same result.
#[test]
fn minified_equivalent() {
    for scheme in SCHEMES {
        let a = render(scheme, false);
        let b = render(scheme, true);
        // Both trees are built from the same description: same node indices.
        for i in 0..a.styles.len() {
            assert_eq!(normalized(a.at(i)), normalized(b.at(i)), "mismatch at {}", a.tree.nodes[i].tag);
        }
        assert_eq!(normalized(a.resolver.body_style()), normalized(b.resolver.body_style()));
    }
}

#[test]
fn performance() {
    // ~200 elements against ~200 rules.
    let mut css = REFERENCE_SHEETS.join("\n");
    for i in 0..180 {
        css += &format!("\n.c{i} > .item:nth-child(2n+1) {{ padding: {}px; color: var(--text); }}", i % 7);
        css += &format!("\n.c{i}.active, #id{i} {{ margin: 1rem calc(100% - {i}px); border: 1px solid var(--border); }}");
    }
    let sheet = StyleSheet::new(&css);
    let tree = Tree::new(
        n("main").cls("page").kids(
            (0..20)
                .map(|g| {
                    n("section")
                        .cls(&format!("c{g}"))
                        .kids((0..9).map(|i| n("div").cls(&format!("item x{i}")).kids(vec![n("span").cls("label")])).collect())
                })
                .collect(),
        ),
    );
    let resolver = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[&sheet], env(ColorScheme::Dark));
    let mut count = 0usize;
    fn walk(r: &StyleResolver, t: &Tree, i: usize, p: &ComputedStyle, count: &mut usize) {
        let st = r.resolve::<_, &str>(&t.node(i), None, Some(p));
        *count += 1;
        for &c in &t.nodes[i].children {
            walk(r, t, c, &st, count);
        }
    }
    let root_style = resolver.root_style().clone();
    let iterations = 5;
    let start = Instant::now();
    for _ in 0..iterations {
        walk(&resolver, &tree, 0, &root_style, &mut count);
    }
    let ms = start.elapsed().as_secs_f64() * 1000.0 / iterations as f64;
    println!(
        "bake-css perf: {} elements, {} rules: {:.3} ms per pass",
        count / iterations,
        resolver.active_rule_count(),
        ms
    );
    assert!(count / iterations > 350);
    // The Swift engine's printout was 381 elements, 424 rules; Chromium's UA sheet has 13 rules
    // more than the WebKit one it had (`video { object-fit: contain }` among them), and the two
    // `[popover]` rules, the two `dialog:modal` rules, the three `dir` rules, the built-in
    // container, list and image defaults, the three table rules (cell padding and vertical-align),
    // and the two date/time and color input rules.
    assert_eq!(count / iterations, 381);
    assert_eq!(resolver.active_rule_count(), 452);
    // Wall-clock bound (debug build): it depends on the machine's load, so it gates only with
    // BAKE_PERF_ASSERT=1.
    if std::env::var("BAKE_PERF_ASSERT").is_ok_and(|v| v == "1") {
        assert!(ms < 250.0, "{ms:.3} ms per pass");
    }
}
