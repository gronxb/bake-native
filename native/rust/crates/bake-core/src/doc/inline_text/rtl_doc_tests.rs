//! Right-to-left text through `Doc`: the pieces the host is given, from left to right.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use bake_host::{MockHostConfig, NativeHostConfig};

const CSS: &str = r#"
.p { width: 240px; font-size: 16px; line-height: 24px; }
.rtl { direction: rtl; }
.w100 { width: 100px; }
.w40 { width: 40px; }
.lines { white-space: pre-line; }
.cut { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.pill { padding: 0 6px; border: 1px solid #0a84ff; border-radius: 6px; }
"#;

/// Each piece as (text, x, width, right to left). The strings are in reading order.
type Piece = (String, f32, f32, bool);

/// `lead`, then a pill with `pill`, in a paragraph with `classes`. Pieces of line 0, left to right.
unsafe fn pieces(classes: &str, lead: &str, pill: &str) -> Vec<Piece> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
    doc.load_stylesheet(CSS);
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, classes);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    for (class, text) in [("", lead), ("pill", pill)] {
        if text.is_empty() {
            continue;
        }
        let n = doc.create_node(Tag::Text);
        doc.set_class_list(n, class);
        doc.set_text(n, text);
        doc.insert_node(p, n, std::ptr::null_mut());
    }
    doc.commit(300., 200.);
    let runs = &doc.host.views[&MockHostConfig::view_from_raw((*p).view)].text_runs.as_ref().unwrap().runs;
    let mut out: Vec<Piece> = decoded_paint(&doc, p)
        .inline_texts
        .iter()
        .filter(|t| t.line == 0)
        .map(|t| {
            let text = if t.is_ellipsis { "…" } else { &runs[t.run].text[t.utf8_start..t.utf8_end] };
            (text.to_owned(), t.xywh[0], t.xywh[2], t.rtl)
        })
        .collect();
    out.sort_by(|a, b| a.1.total_cmp(&b.1));
    out
}

fn assert_pieces(got: &[Piece], want: &[(&str, f32, f32, bool)]) {
    let texts: Vec<_> = got.iter().map(|p| (p.0.as_str(), p.3)).collect();
    assert_eq!(texts, want.iter().map(|w| (w.0, w.3)).collect::<Vec<_>>());
    for (g, w) in got.iter().zip(want) {
        assert!((g.1 - w.1).abs() <= 0.05 && (g.2 - w.2).abs() <= 0.05, "{g:?}, want {w:?}");
    }
}

#[test]
fn latin_text_and_digits_keep_their_own_direction_in_a_hebrew_line() {
    unsafe {
        let got = pieces("p rtl", "אב 120 ", "גד RTL");
        let order: Vec<_> = got.iter().map(|p| (p.0.as_str(), p.3)).collect();
        assert_eq!(
            order,
            [("RTL", false), (" ", true), ("גד", true), (" ", true), ("120", false), (" ", true), ("אב", true)]
        );
    }
}

#[test]
fn hebrew_text_keeps_its_own_direction_in_a_latin_line() {
    unsafe {
        let got = pieces("p", "ab שלום 12 ", "גד");
        let order: Vec<_> = got.iter().map(|p| (p.0.as_str(), p.3)).collect();
        assert_eq!(
            order,
            [("ab ", false), ("גד", true), (" ", true), ("12", false), (" ", true), ("שלום", true)]
        );
    }
}

#[test]
fn a_hebrew_word_is_placed_without_the_space_after_it() {
    unsafe {
        // Right to left in 100px: the word at 76..100, its space at 68..76, the pill at 38..68.
        // As one piece, a host that draws the space outside the piece (Core Text) loses the gap.
        let got = pieces("p rtl w100", "אבג ", "דה");
        assert_pieces(&got, &[("דה", 45.0, 16.0, true), (" ", 68.0, 8.0, true), ("אבג", 76.0, 24.0, true)]);
    }
}

#[test]
fn a_forced_break_after_a_hebrew_word_adds_no_piece() {
    unsafe {
        for (classes, x) in [("p lines w100", 0.0), ("p rtl lines w100", 76.0)] {
            // The pill is on the second line.
            assert_pieces(&pieces(classes, "אבג\n", "דה"), &[("אבג", x, 24.0, true)]);
        }
    }
}

#[test]
fn a_hebrew_line_cut_after_a_space_keeps_the_gap_before_the_ellipsis() {
    unsafe {
        // 40px hold the ellipsis and four glyphs: the word at 16..40 and its space at 8..16.
        let got = pieces("p rtl w40 cut", "אבג דהו זח", "");
        assert_pieces(&got, &[("…", 0.0, 8.0, true), (" ", 8.0, 8.0, true), ("אבג", 16.0, 24.0, true)]);
    }
}
