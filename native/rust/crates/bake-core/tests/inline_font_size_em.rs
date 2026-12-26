//! Lengths of a class that depend on the font size use the inline `font-size` of the same element (#1143).
//!
//! Every expected value is from `getComputedStyle` in Chromium 159.0.8154.6, for a page with [`CSS`] where `div`
//! stands for a View: `chrome-headless-shell --dump-dom --force-device-scale-factor=<1|3> file://<page>`.
//! Both scales give the same numbers.
mod support;
use bake_core::node::Node;
use bake_core::style::{Dim, StyleComputed};
use bake_core::style_keys::{StyleKey, UNIT_EM, UNIT_PERCENT, UNIT_POINT, UNIT_REM, UNIT_UNSET};
use bake_core::tags::Tag;
use support::{MockDoc, mock_doc};

const CSS: &str = "
    .pad { padding: 1em } .mar { margin: 1em } .w { width: 5em } .min { min-height: 3em }
    .rad { border-radius: 1em } .gap { gap: 1em } .ins { position: relative; left: 1em } .basis { flex-basis: 4em }
    .ls { letter-spacing: 0.1em } .lhp { line-height: 150% } .lhe { line-height: 1.5em } .lhn { line-height: 1.5 }
    .ch { padding: 1ch } .var { --p: 1em; padding: var(--p) } .calc { padding: calc(1em + 5px) }
    .own { font-size: 10px; padding: 1em } .important { font-size: 18px !important; padding: 1em }
    .mono { font-family: monospace } .mono-pad { font-family: monospace; padding: 1em }
    .sans { font-family: Arial; padding: 1em } .rem { padding: 1rem } .px { padding: 7px }";

/// The core rounds a line height to this, as Chromium's layout does.
const LAYOUT_UNIT: f32 = 1. / 64.;

type Read = fn(&StyleComputed) -> f32;

/// The inline sizes of a row, and what they are: none, 20px, 1.2em, 120%, 1.25rem.
const SIZES: [Option<(f64, u8)>; 5] =
    [None, Some((20., UNIT_POINT)), Some((1.2, UNIT_EM)), Some((120., UNIT_PERCENT)), Some((1.25, UNIT_REM))];
/// One em at each of [`SIZES`].
const EM: [f32; 5] = [16., 20., 19.2, 19.2, 20.];
/// The same for the generic monospace family, whose `medium` is 13px.
const MONO_EM: [f32; 5] = [13., 20., 15.6, 15.6, 20.];

fn px(dim: Dim) -> f32 {
    match dim {
        Dim::Point(value) => value,
        other => panic!("no px length: {other:?}"),
    }
}

fn font_size(c: &StyleComputed) -> f32 {
    c.inherited.font_size
}

fn padding(c: &StyleComputed) -> f32 {
    px(c.padding_top)
}

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

unsafe fn set_size(doc: &mut MockDoc, node: *mut Node, size: Option<(f64, u8)>) {
    let (value, unit) = size.unwrap_or((0., UNIT_UNSET));
    doc.set_style(node, StyleKey::FontSize, value, unit);
}

/// What `read` gives for an element of `class` with each of [`SIZES`], every size in a document of its own.
unsafe fn alone(class: &str, read: Read) -> [f32; 5] {
    SIZES.map(|size| {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let node = append(&mut doc, root, class);
        set_size(&mut doc, node, size);
        doc.commit(400., 800.);
        read(&(*node).computed)
    })
}

/// The same with all sizes in one document, below one parent.
unsafe fn together(class: &str, read: Read) -> [f32; 5] {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let root = doc.root;
    let nodes = SIZES.map(|size| {
        let node = append(&mut doc, root, class);
        set_size(&mut doc, node, size);
        node
    });
    doc.commit(400., 800.);
    nodes.map(|node| read(&(*node).computed))
}

fn check(rows: &[(&str, Read, [f32; 5])]) {
    let mut wrong = Vec::new();
    for &(class, read, expected) in rows {
        for (how, got) in unsafe { [("alone", alone(class, read)), ("together", together(class, read))] } {
            if got.iter().zip(expected).any(|(g, e)| (g - e).abs() >= LAYOUT_UNIT) {
                wrong.push(format!("`{class}` {how}: {got:?}, Chromium {expected:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "none, 20px, 1.2em, 120%, 1.25rem\n{}", wrong.join("\n"));
}

#[test]
fn em_lengths_of_the_box_use_the_inline_size() {
    check(&[
        ("pad", padding, EM),
        ("mar", |c| px(c.margin_left), EM),
        ("w", |c| px(c.width), EM.map(|em| em * 5.)),
        ("min", |c| px(c.min_height), EM.map(|em| em * 3.)),
        ("rad", |c| c.border_radius_tl, EM),
        ("gap", |c| c.row_gap.or(c.gap).unwrap_or(0.), EM),
        ("ins", |c| px(c.left), EM),
        ("basis", |c| px(c.flex_basis), EM.map(|em| em * 4.)),
    ]);
}

#[test]
fn em_letter_spacing_uses_the_inline_size() {
    check(&[("ls", |c| c.inherited.letter_spacing, EM.map(|em| em * 0.1))]);
}

#[test]
fn line_height_in_percent_and_em_uses_the_inline_size() {
    let line = |c: &StyleComputed| c.inherited.line_height;
    check(&[("lhp", line, EM.map(|em| em * 1.5)), ("lhe", line, EM.map(|em| em * 1.5))]);
}

/// `1ch` is half an em here, as the core takes it; in Chromium's default font it is as well.
#[test]
fn ch_var_and_calc_use_the_inline_size() {
    check(&[("ch", padding, EM.map(|em| em * 0.5)), ("var", padding, EM), ("calc", padding, EM.map(|em| em + 5.))]);
}

#[test]
fn an_inline_size_beats_the_size_of_the_class_for_its_em_too() {
    check(&[("own", font_size, [10., 20., 19.2, 19.2, 20.]), ("own", padding, [10., 20., 19.2, 19.2, 20.])]);
}

#[test]
fn a_relative_inline_size_on_a_monospace_element_starts_from_13px() {
    check(&[("mono", font_size, MONO_EM), ("mono-pad", font_size, MONO_EM), ("mono-pad", padding, MONO_EM)]);
}

/// CSS Cascade 5 §6.1: an important declaration of a style sheet beats the `style` attribute.
#[test]
fn an_important_class_size_beats_the_inline_size() {
    check(&[("important", font_size, [18.; 5]), ("important", padding, [18.; 5])]);
}

/// Guard: right before the repair as well.
#[test]
fn lengths_that_need_no_font_size_stay() {
    check(&[
        ("rem", padding, [16.; 5]),
        ("px", padding, [7.; 5]),
        ("lhn", |c| c.inherited.line_height, EM.map(|em| em * 1.5)),
    ]);
}

/// The size of the element, its padding, and the elements below: #1141 and #1143 in one tree.
#[test]
fn a_relative_inline_size_reaches_the_padding_and_the_children() {
    unsafe {
        for size in [(1.2, UNIT_EM), (120., UNIT_PERCENT)] {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let parent = append(&mut doc, root, "pad");
            set_size(&mut doc, parent, Some(size));
            let nodes = [parent, append(&mut doc, parent, "pad"), append(&mut doc, parent, "mono-pad")];
            doc.commit(400., 800.);
            let got = nodes.map(|n| [font_size(&(*n).computed), padding(&(*n).computed)]);
            for (got, expected) in got.iter().flatten().zip([19.2, 19.2, 19.2, 19.2, 15.6, 15.6]) {
                assert!((got - expected).abs() < 1e-3, "{size:?}: got {got}, Chromium {expected}");
            }
        }
    }
}

#[test]
fn em_lengths_follow_an_inline_size_that_changes_and_goes() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let node = append(&mut doc, root, "pad");
        let mut seen = Vec::new();
        for size in [None, Some((20., UNIT_POINT)), Some((10., UNIT_POINT)), Some((20., UNIT_POINT)), None] {
            set_size(&mut doc, node, size);
            doc.commit(400., 800.);
            seen.push(padding(&(*node).computed));
        }
        assert_eq!(seen, [16., 20., 10., 20., 16.]);
    }
}

/// `medium` is 13px for the generic monospace family and 16px for every other one, also below a parent of the other kind.
#[test]
fn a_relative_inline_size_counts_from_the_medium_of_its_own_family() {
    unsafe {
        for (size, expected) in SIZES.into_iter().zip([16., 20., 19.2, 19.2, 20.]).zip(MONO_EM).map(|((s, a), b)| (s, [a, b, b, a])) {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let mono = append(&mut doc, root, "mono");
            let sans = append(&mut doc, mono, "sans");
            let inner = append(&mut doc, mono, "mono-pad");
            set_size(&mut doc, sans, size);
            set_size(&mut doc, inner, size);
            let nodes = [sans, inner, append(&mut doc, sans, "mono-pad"), append(&mut doc, sans, "pad")];
            doc.commit(400., 800.);
            for (node, expected) in nodes.into_iter().zip(expected) {
                let got = [font_size(&(*node).computed), padding(&(*node).computed)];
                assert!(got.iter().all(|g| (g - expected).abs() < 1e-3), "{size:?}: got {got:?}, Chromium {expected}");
            }
        }
    }
}

/// Siblings of one class share their style. It depends on a relative inline size here (the `medium` of monospace is
/// another one than the parent's), and not on one in px.
#[test]
fn siblings_with_a_px_size_and_a_relative_size_keep_their_own() {
    unsafe {
        for order in [[1, 2, 0], [2, 1, 0], [0, 1, 2], [0, 2, 1]] {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let nodes = order.map(|i| {
                let node = append(&mut doc, root, "mono");
                set_size(&mut doc, node, SIZES[i]);
                node
            });
            doc.commit(400., 800.);
            let got = nodes.map(|node| font_size(&(*node).computed));
            assert_eq!(got, order.map(|i| MONO_EM[i]), "sizes {order:?} of SIZES");
        }
    }
}

/// An element of `class` with the inline size `em`, at a text size of 1.5: the default size is 24px.
unsafe fn with_larger_text(class: &str, em: f64, read: Read) -> f32 {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    doc.set_font_scale(1.5);
    let root = doc.root;
    let node = append(&mut doc, root, class);
    set_size(&mut doc, node, Some((em, UNIT_EM)));
    doc.commit(400., 800.);
    read(&(*node).computed)
}

/// Inline sizes in em and Chromium's px with `--blink-settings=defaultFontSize=24`. The first two are the factors of
/// the keywords `large` (28.8px there) and `x-small` (18px).
const LARGER_TEXT: [(f64, f32); 3] = [(1.125, 27.), (0.625, 15.), (1.2, 28.8)];

/// Guard: right before the repair as well.
#[test]
fn an_inline_em_size_is_no_keyword_with_a_larger_text_size() {
    for (em, expected) in LARGER_TEXT {
        for class in ["pad", "px"] {
            let got = unsafe { with_larger_text(class, em, font_size) };
            assert!((got - expected).abs() < 1e-3, "`{class}` {em}em: {got}, Chromium {expected}");
        }
    }
}

#[test]
fn em_lengths_use_the_inline_size_with_a_larger_text_size() {
    for (em, expected) in LARGER_TEXT {
        let got = unsafe { with_larger_text("pad", em, padding) };
        assert!((got - expected).abs() < 1e-3, "{em}em: {got}, Chromium {expected}");
    }
}
