//! Lengths of the core beside those of Chromium 159.0.8154.6, at six device scales.
//! The numbers come from `probes/lengths/chromium.cjs`: one browser for each scale, started with
//! `--force-device-scale-factor=<scale>`. Boxes are in units of 1/64 device px.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::*;
use std::{ffi::c_void, ptr::null_mut};
use support::{MockDoc, mock_doc};

const SCALES: [f32; 6] = [1., 1.5, 2., 2.625, 3., 4.];

fn mock(dpr: f32, css: &str) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = dpr;
    unsafe { doc.load_stylesheet(&format!("body {{ margin: 0 }} {css}")) };
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// 1/64 device pixels.
fn units(css: f32, scale: f32) -> f64 {
    f64::from(css) * f64::from(scale) * 64.
}

/// A box of 10 x 10 px in one of 300 x 200 px with one inset: its left edge for `left` and `right`, its top edge
/// for `top` and `bottom`.
const INSETS: [(f32, [[f64; 4]; 6]); 6] = [
    (0.35, [[22., 22., 18538., 12138.], [33., 33., 27807., 18207.], [44., 44., 37076., 24276.], [58., 58., 48662., 31862.], [67., 67., 55613., 36413.], [89., 89., 74151., 48551.]]),
    (2.4, [[153., 153., 18407., 12007.], [230., 230., 27610., 18010.], [307., 307., 36813., 24013.], [403., 403., 48317., 31517.], [460., 460., 55220., 36020.], [614., 614., 73626., 48026.]]),
    (7.77, [[497., 497., 18063., 11663.], [745., 745., 27095., 17495.], [994., 994., 36126., 23326.], [1305., 1305., 47415., 30615.], [1491., 1491., 54189., 34989.], [1989., 1989., 72251., 46651.]]),
    (33.3, [[2131., 2131., 16429., 10029.], [3196., 3196., 24644., 15044.], [4262., 4262., 32858., 20058.], [5594., 5594., 43126., 26326.], [6393., 6393., 49287., 30087.], [8524., 8524., 65716., 40116.]]),
    (77.7, [[4972., 4972., 13588., 7188.], [7459., 7459., 20381., 10781.], [9945., 9945., 27175., 14375.], [13053., 13053., 35667., 18867.], [14918., 14918., 40762., 21562.], [19891., 19891., 54349., 28749.]]),
    (-2.4, [[-153., -153., 18713., 12313.], [-230., -230., 28070., 18470.], [-307., -307., 37427., 24627.], [-403., -403., 49123., 32323.], [-460., -460., 56140., 36940.], [-614., -614., 74854., 49254.]]),
];

#[test]
fn each_inset_is_cut_to_the_unit_of_chromium() {
    let mut wrong = Vec::new();
    for (inset, rows) in INSETS {
        for (scale, row) in SCALES.into_iter().zip(rows) {
            for (side, expected) in ["left", "top", "right", "bottom"].into_iter().zip(row) {
                unsafe {
                    let mut doc = mock(scale, "");
                    let root = doc.root;
                    let outer = add(&mut doc, root, Tag::View, "position: absolute; left: 0; top: 0; width: 300px; height: 200px");
                    let style = format!("position: absolute; width: 10px; height: 10px; {side}: {inset}px");
                    let node = add(&mut doc, outer, Tag::View, &style);
                    doc.commit(1000., 1000.);
                    let rect = doc.node_rect(node);
                    let got = units(if matches!(side, "left" | "right") { rect.x } else { rect.y }, scale);
                    if (got - expected).abs() >= 0.02 {
                        wrong.push(format!("{side}: {inset}px at {scale}: {got}, Chromium {expected}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 144\n{}", wrong.len(), wrong.join("\n"));
}

/// Two boxes and a gap of 6px in a row with the style of the one in `probes/lengths/chromium.cjs`. The root is a block,
/// as `body` is, so `align-self` would leave the row as wide as the page. Returns whether the second box is on another
/// line, and the width of the row.
unsafe fn row_of(scale: f32, widths: [f32; 2], width: &str) -> (bool, f32) {
    let mut doc = mock(scale, "");
    let root = doc.root;
    let style = format!("position: absolute; left: 0; top: 0; width: {width}; flex-direction: row; flex-wrap: wrap; gap: 6px");
    let row = add(&mut doc, root, Tag::View, &style);
    let [a, b] = widths.map(|width| add(&mut doc, row, Tag::View, &format!("width: {width}px; height: 10px")));
    doc.commit(1000., 1000.);
    (doc.node_rect(a).y != doc.node_rect(b).y, doc.node_rect(row).w)
}

/// The row is as wide as its content.
unsafe fn wrapped(scale: f32, widths: [f32; 2]) -> (bool, f32) {
    let (wraps, width) = row_of(scale, widths, "max-content");
    let content = widths[0] + widths[1] + 6.;
    assert!((width - content).abs() < 1., "the row is {width}px wide and its content {content}px, at {scale}");
    (wraps, width)
}

/// 130 to 189 and 122 to 181 device px. Chromium wraps none of the 3,600 pairs at any of the scales.
#[test]
fn a_row_of_its_contents_width_wraps_nothing() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        let mut count = 0;
        for i in 0..60_u8 {
            for j in 0..60_u8 {
                let widths = [130. + f32::from(i), 122. + f32::from(j)].map(|px| px / scale);
                count += u32::from(unsafe { wrapped(scale, widths) }.0);
            }
        }
        if count != 0 {
            wrong.push(format!("{count} of 3600 at {scale}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join(", "));
}

/// The width of a row with the two fields of an iPhone form, 88.667 and 62.667px, at each scale.
const FIELDS: [f64; 6] = [10068., 15104., 20138., 26432., 30208., 40276.];

/// The two fields of an iPhone form: one line in Chromium, and this width of the row.
#[test]
fn two_fields_with_thirds_of_a_pixel_stay_on_one_line() {
    for (scale, expected) in SCALES.into_iter().zip(FIELDS) {
        let (wraps, width) = unsafe { wrapped(scale, [88.667, 62.667]) };
        assert!(!wraps, "at {scale}");
        let got = units(width, scale);
        assert!((got - expected).abs() < 0.02, "at {scale}: {got}, Chromium {expected}");
    }
}

/// The control: a row that is one unit narrower than its content wraps, in Chromium too (`probes/lengths/one-unit.cjs`).
/// The middle between two units is cut to the lower one.
#[test]
fn a_row_one_unit_narrower_than_its_content_wraps() {
    for (scale, content) in SCALES.into_iter().zip(FIELDS) {
        for (width, wraps) in [(content, false), (content - 1., true)] {
            let px = (width + 0.5) / 64. / f64::from(scale);
            let (got, w) = unsafe { row_of(scale, [88.667, 62.667], &format!("{px}px")) };
            assert!((units(w, scale) - width).abs() < 0.02, "{} units at {scale}, not {width}", units(w, scale));
            assert_eq!(got, wraps, "a row of {width} units at {scale}");
        }
    }
}

struct Edit {
    label: &'static str,
    padding: f32,
    width: f32,
}

/// A page with text, shares, percentages, gaps and a wrapping row. Each edit changes one length or text of it.
struct Page {
    doc: Box<MockDoc>,
    outer: *mut Node,
    rows: Vec<*mut Node>,
    labels: Vec<*mut Node>,
    nodes: Vec<*mut Node>,
}

impl Page {
    unsafe fn new(scale: f32, edit: &Edit) -> Self {
        let mut doc = mock(scale, "");
        let root = doc.root;
        let outer = add(&mut doc, root, Tag::View, "gap: 1.1px");
        let mut page = Self { doc, outer, rows: Vec::new(), labels: Vec::new(), nodes: vec![outer] };
        for i in 0..8_u8 {
            let doc = &mut page.doc;
            let row = add(doc, outer, Tag::View, "");
            let size = 11.3 + f32::from(i) * 0.9;
            let label = add(doc, row, Tag::Text, &format!("display: block; font-size: {size}px; line-height: 1.37"));
            let share = add(doc, row, Tag::View, "flex: 1; height: 7.3px; margin: 0.15rem");
            let part = add(doc, share, Tag::View, "width: 33.3%; height: 2.4px");
            page.rows.push(row);
            page.labels.push(label);
            page.nodes.extend([row, label, share, part]);
        }
        page.apply(edit);
        page
    }

    unsafe fn apply(&mut self, edit: &Edit) {
        self.doc.set_attr(self.outer, "style", Some(&format!("gap: 1.1px; width: {}px", edit.width)));
        for &row in &self.rows {
            let style = format!("flex-direction: row; gap: 0.7px; padding: {}px 2.4px", edit.padding);
            self.doc.set_attr(row, "style", Some(&style));
        }
        for &label in &self.labels {
            self.doc.set_text(label, edit.label);
        }
        self.doc.commit(402., 2000.);
    }

    unsafe fn frames(&self) -> Vec<[u32; 4]> {
        let frame = |&node: &*mut Node| {
            let f = self.doc.node_layout_frame(node);
            [f.x, f.y, f.w, f.h].map(f32::to_bits)
        };
        self.nodes.iter().map(frame).collect()
    }
}

/// A page that was edited has the same bits in every box as a new page with the same content.
#[test]
fn an_edited_page_is_laid_out_like_a_new_one() {
    let start = || Edit { label: "Label", padding: 0.35, width: 301.7 };
    let edits = [
        start(),
        Edit { label: "Other words", ..start() },
        Edit { padding: 2.4, ..start() },
        Edit { width: 333.3, ..start() },
        Edit { label: "A label with more words than its row can hold on one line", padding: 7.77, width: 201.1 },
        start(),
    ];
    for scale in SCALES {
        unsafe {
            let mut edited = Page::new(scale, &edits[0]);
            let first = edited.frames();
            for (i, edit) in edits.iter().enumerate().skip(1) {
                edited.apply(edit);
                let frames = edited.frames();
                assert_eq!(frames, Page::new(scale, edit).frames(), "edit {i} at {scale}");
                assert_eq!(frames == first, i == edits.len() - 1, "edit {i} at {scale} has to change the page");
            }
        }
    }
}

/// The right edge that a host draws for a percentage of a column of 101 px, in device px. Measured for #493.
#[test]
fn a_percentage_ends_at_the_device_pixel_of_chromium() {
    for (scale, width, expected) in [(1.5, "2.31%", 3.), (2.625, "0.57%", 2.), (3., "0.17%", 1.)] {
        unsafe {
            let mut doc = mock(scale, "");
            let root = doc.root;
            let column = add(&mut doc, root, Tag::View, "width: 101px");
            let node = add(&mut doc, column, Tag::View, &format!("width: {width}; height: 10px"));
            doc.commit(402., 800.);
            let frame = doc.host.views[&MockViewId((*node).view as usize)].frame.unwrap();
            assert_eq!(((frame.x + frame.w) * scale).round(), expected, "{width} at {scale}");
        }
    }
}

/// `x` of Bake Parity Sans: 1020 / 2048 em.
unsafe extern "C" fn parity_sans(
    _ctx: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    _max_lines: u8,
    _max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    *out_w = len as f32 * font_size * (1020. / 2048.);
    *out_h = (font_size * 1.25).round();
}

/// Letters in a field with `field-sizing: content` at a font size of 16 device px, and the width of the field in
/// device px: the width of its text, at each of the scales. Chromium does not round it to a whole pixel.
const FITTED_FIELDS: [(usize, f64); 10] = [
    (32, 255.),
    (64, 510.),
    (96, 765.),
    (128, 1020.),
    (160, 1275.),
    (192, 1530.),
    (224, 1785.),
    (256, 2040.),
    (33, 262.96875),
    (34, 270.9375),
];

#[test]
fn a_field_that_fits_its_content_is_as_wide_as_its_text() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        for (letters, expected) in FITTED_FIELDS {
            unsafe {
                let css = ".f { position: absolute; margin: 0; border: 0; padding: 0; line-height: 20px; field-sizing: content }";
                let mut doc = mock(scale, &format!("{css} .f {{ font-size: {}px }}", 16. / scale));
                doc.hooks_mut().measure_text = Some(parity_sans);
                let root = doc.root;
                let field = doc.create_node(Tag::TextInput);
                doc.set_class_list(field, "f");
                doc.insert_node(root, field, null_mut());
                doc.set_attr(field, "value", Some(&"x".repeat(letters)));
                doc.commit(4000., 800.);
                let got = units(doc.node_rect(field).w, scale) / 64.;
                if (got - expected).abs() >= 0.02 {
                    wrong.push(format!("{letters} letters at {scale}: {got}, Chromium {expected}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 60\n{}", wrong.len(), wrong.join("\n"));
}

/// `font-size` in CSS px, and the size at which Chromium shapes the text, in device px.
const FONT_SIZES: [(f32, [f64; 6]); 6] = [
    (30., [30., 45., 60., 78.75, 90., 120.]),
    (37.0182, [37.01, 55.52, 74.03, 97.17, 111.05, 148.07]),
    (36.98, [36.98, 55.47, 73.96, 97.07, 110.94, 147.92]),
    (19.0667, [19.06, 28.6, 38.13, 50.05, 57.2, 76.26]),
    (13.3333, [13.33, 19.99, 26.66, 34.99, 39.99, 53.33]),
    (11.111, [11.11, 16.66, 22.22, 29.16, 33.33, 44.44]),
];

#[test]
fn a_text_is_measured_at_the_font_size_of_chromium() {
    let mut wrong = Vec::new();
    for (size, rows) in FONT_SIZES {
        for (scale, expected) in SCALES.into_iter().zip(rows) {
            unsafe {
                let mut doc = mock(scale, "");
                let root = doc.root;
                let node = add(&mut doc, root, Tag::Text, &format!("display: block; font-size: {size}px"));
                doc.set_text(node, "xxxx");
                doc.commit(402., 800.);
                let asked = doc.host.calls.iter().find_map(|call| match call {
                    HostCall::MeasureText { req, .. } if req.text == "xxxx" => Some(f64::from(req.font_size)),
                    _ => None,
                });
                let got = asked.expect("the text was measured") * f64::from(scale);
                if (got - expected).abs() >= 0.002 {
                    wrong.push(format!("{size}px at {scale}: {got}, Chromium {expected}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 36\n{}", wrong.len(), wrong.join("\n"));
}
