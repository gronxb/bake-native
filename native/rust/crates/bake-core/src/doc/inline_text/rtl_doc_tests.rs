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
.w56 { width: 56px; }
.w12 { width: 12px; }
.lines { white-space: pre-line; }
.cut { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.pill { padding: 0 6px; border: 1px solid #0a84ff; border-radius: 6px; }
"#;

/// Each piece as (text, x, width, right to left). The strings are in reading order.
type Piece = (String, f32, f32, bool);

/// `lead`, then a pill with `pill`, in a paragraph with `classes`. Pieces of line 0, left to right.
/// Without a box or a cut the host is given no pieces; then these are the core's own.
unsafe fn pieces(classes: &str, lead: &str, pill: &str) -> Vec<Piece> {
    pieces_measured(fixed_measure, None, classes, lead, pill)
}

unsafe fn pieces_measured(
    styled: StyledMeasureFn, run_advances: Option<RunAdvancesFn>, classes: &str, lead: &str, pill: &str,
) -> Vec<Piece> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(styled);
    doc.run_advances = run_advances;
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
    let painted = decoded_paint(&doc, p).inline_texts;
    let mut out: Vec<Piece> = if painted.is_empty() {
        let own = (*p).text_fragments().iter().filter(|f| f.line == 0);
        own.map(|f| (f.text.clone(), f.frame.x, f.frame.w, f.rtl)).collect()
    } else {
        let runs = &doc.host.views[&MockHostConfig::view_from_raw((*p).view)].text_runs.as_ref().unwrap().runs;
        let own = painted.iter().filter(|t| t.line == 0);
        own.map(|t| {
            let text = if t.is_ellipsis { "…" } else { &runs[t.run].text[t.utf8_start..t.utf8_end] };
            (text.to_owned(), t.xywh[0], t.xywh[2], t.rtl)
        })
        .collect()
    };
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

thread_local! {
    /// The text and the direction of each part that `directed_advances` shaped.
    static MEASURED: std::cell::RefCell<Vec<(String, bool)>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn is_hebrew(c: char) -> bool {
    ('\u{5d0}'..='\u{5ea}').contains(&c)
}

/// 8px for each character shaped in its own direction and 10px in the other one, as kerning can
/// give another width there.
fn directed_advances(
    _: &[String], text: &str, _: f32, _: u16, _: bool, direction: RunDirection<'_>, _: u8,
) -> Option<Vec<f32>> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let (mut widths, mut start) = (vec![], 0);
    for (end, rtl) in direction.parts(units.len()) {
        let part = String::from_utf16(&units[start..end]).unwrap();
        widths.extend(part.chars().map(|c| if c == ' ' || is_hebrew(c) == rtl { 8. } else { 10. }));
        MEASURED.with_borrow_mut(|parts| parts.push((part, rtl)));
        start = end;
    }
    Some(widths)
}

/// A host that is not told the direction: 10px for a Hebrew character.
unsafe fn undirected_measure(
    _: *mut std::ffi::c_void, _: &[String], text: &str, _: f32, _: u16, _: bool, _: u8, _: f32, _: u8, _: u8,
) -> Option<(f32, f32)> {
    Some((text.chars().map(|c| if is_hebrew(c) { 10. } else { 8. }).sum(), 20.))
}

#[test]
fn every_part_is_measured_in_the_direction_it_is_drawn_in() {
    unsafe {
        for (classes, lead, pill, calls) in [
            ("p", "ab שלום 12 ", "גד", &[("ab ", false), ("שלום ", true), ("12", false), (" ", true), ("גד", true)][..]),
            ("p rtl", "אב 120 ", "גד RTL", &[("אב ", true), ("120", false), (" ", true), ("גד ", true), ("RTL", false)][..]),
            ("p rtl", "ab ", "cd", &[("ab ", false), ("cd", false)][..]),
            // In one direction a run is one part.
            ("p", "ab 12 ", "cd", &[("ab 12 ", false), ("cd", false)][..]),
        ] {
            MEASURED.take();
            let got = pieces_measured(fixed_measure, Some(directed_advances), classes, lead, pill);
            let measured = MEASURED.take();
            assert_eq!(measured.iter().map(|(t, r)| (t.as_str(), *r)).collect::<Vec<_>>(), calls, "{classes}");
            for (text, _, width, _) in &got {
                assert!((width - text.chars().count() as f32 * 8.).abs() <= 0.05, "{classes}: {text:?} is {width}px");
            }
        }
    }
}

#[test]
fn a_cut_hebrew_piece_is_measured_right_to_left() {
    unsafe {
        // As in the test above, 40px hold the ellipsis and four glyphs of 8px.
        let got = pieces_measured(undirected_measure, Some(directed_advances), "p rtl w40 cut", "אבג דהו זח", "");
        assert_pieces(&got, &[("…", 0.0, 8.0, true), (" ", 8.0, 8.0, true), ("אבג", 16.0, 24.0, true)]);
    }
}

/// Chromium 159.0.8154.6 leaves the text where it is and cuts it at the end of the line. A piece in
/// the other direction has its first letters there, and they go.
#[test]
fn a_piece_against_the_direction_of_the_line_loses_its_first_letters() {
    unsafe {
        let got = pieces("p w56 cut", "ab אבגדהו", "");
        assert_pieces(&got, &[("ab ", 0.0, 24.0, false), ("דהו", 24.0, 24.0, true), ("…", 48.0, 8.0, false)]);
        let got = pieces("p rtl w56 cut", "אב abcdef", "");
        assert_pieces(
            &got,
            &[("…", 0.0, 8.0, true), ("def", 8.0, 24.0, false), (" ", 32.0, 8.0, true), ("אב", 40.0, 16.0, true)],
        );
        // One letter always stays, here the one at the start of the line.
        let got = pieces("p w12 cut", "אבגדהו", "");
        assert_pieces(&got, &[("ו", 0.0, 8.0, true), ("…", 8.0, 8.0, false)]);
    }
}

/// The orders are those of Chromium 159.0.8154.6. The first letter of the text has no say.
#[test]
fn the_order_follows_the_css_direction_of_the_paragraph() {
    unsafe {
        for (text, ltr, rtl) in [
            ("שלום RTL 120", "שלום RTL 120", "RTL 120 שלום"),
            ("120 items new", "120 items new", "items new 120"),
            ("(new) items 120.", "(new) items 120.", ".items 120 (new)"),
            ("- 120 items", "- 120 items", "items 120 -"),
        ] {
            for (classes, want) in [("p", ltr), ("p rtl", rtl)] {
                for (lead, pill) in [(text, ""), ("", text)] {
                    // A right-to-left piece is drawn with mirrored brackets.
                    let mirror = |c: char| match c { '(' => ')', ')' => '(', c => c };
                    let screen: String = pieces(classes, lead, pill)
                        .iter()
                        .map(|(t, _, _, r)| if *r { t.chars().map(mirror).collect() } else { t.clone() })
                        .collect();
                    assert_eq!(screen, want, "{classes}, in a pill: {}", lead.is_empty());
                }
            }
        }
    }
}
