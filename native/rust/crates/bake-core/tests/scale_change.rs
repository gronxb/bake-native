//! The screen gets another scale: the window goes to another monitor, or the user changes the display size. Nothing of
//! the old scale may stay: the host shows what a new document shows at the new scale.
//!
//! The letters here are a whole number of device pixels wide, as in a font with hints. So another scale changes the
//! widths of words, and with them the lines.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{doc::HostFontMetrics, node::Node, tags::Tag};
use bake_host::MockViewId;
use std::{cell::Cell, ptr::null_mut};
use support::{MockDoc, mock_doc};

thread_local!(static SCALE: Cell<f32> = const { Cell::new(1.) });

const SCALES: [f32; 5] = [1., 1.25, 1.5, 2., 2.625];
const WIDTHS: [&str; 7] = ["auto", "0px", "21px", "38.4px", "57px", "76.6px", "96px"];
const TEXTS: [&str; 3] = ["some", "some words", "a longer text of some words"];
/// `(the box of the text, the text)`
const STYLES: [(&str, &str); 9] = [
    ("", "display: block"),
    ("align-items: flex-start", ""),
    ("flex-direction: row", ""),
    ("flex-direction: row", "display: flex"),
    ("", "display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis"),
    ("", "display: block; letter-spacing: 0.3px"),
    ("", "display: block; text-wrap: balance"),
    ("", "display: block; overflow-wrap: anywhere"),
    ("", "display: block; height: 20px; width: 40px"),
];

unsafe fn page(scale: f32, width: &str, (outer, inner): (&str, &str), text: &str) -> (Box<MockDoc>, [*mut Node; 2]) {
    SCALE.set(scale);
    let mut doc = mock_doc();
    doc.dpr = scale;
    doc.load_stylesheet("body { margin: 0; font: 16px/20px Hinted }");
    doc.styled_measure = Some(|_, _, text, size, _, _, max_lines, max_width, _, _| {
        let scale = SCALE.get();
        let letter = (size * 0.6 * scale).round() / scale;
        let wide = |words: &str| words.chars().count() as f32 * letter;
        let (mut lines, mut line, mut widest) = (1, String::new(), 0f32);
        for word in text.split_inclusive(' ') {
            if !line.is_empty() && wide((line.clone() + word).trim_end()) > max_width {
                (lines, line) = (lines + 1, String::new());
            }
            line.push_str(word);
            widest = widest.max(wide(line.trim_end()));
        }
        let lines = if max_lines > 0 { lines.min(i32::from(max_lines)) } else { lines };
        Some((widest, lines as f32 * 20.))
    });
    doc.styled_font_metrics = Some(|_, _, _, _, _| {
        Some(HostFontMetrics { ascent: 15., descent: 4., normal_line_height: 19., ..Default::default() })
    });
    let root = doc.root;
    let mut nodes = [root; 2];
    for (i, (tag, style)) in
        [(Tag::View, format!("width: {width}; {outer}")), (Tag::Text, inner.to_owned())].into_iter().enumerate()
    {
        let node = doc.create_node(tag);
        doc.set_attr(node, "style", Some(&style));
        let parent = if i == 0 { root } else { nodes[0] };
        doc.insert_node(parent, node, null_mut());
        nodes[i] = node;
    }
    doc.set_text(nodes[1], text);
    doc.commit(400., 800.);
    (doc, nodes)
}

/// What the host has of each view: its box, its text, and every painted word.
unsafe fn shown(doc: &MockDoc, nodes: [*mut Node; 2]) -> Vec<String> {
    let mut out = Vec::new();
    for node in nodes {
        let view = MockViewId((*node).view as usize);
        let state = &doc.host.views[&view];
        out.push(format!("box {:?}", state.frame));
        out.push(format!("text {:?}", state.text_runs));
        out.push(format!("paint {:x?}", doc.host.paint.get(&view)));
    }
    out
}

/// `alone`: the desktop host writes `dpr` and says nothing else. The other hosts call `set_environment`.
unsafe fn differences(alone: bool) -> (Vec<String>, usize, usize) {
    let (mut wrong, mut tried, mut other) = (Vec::new(), 0, 0);
    for from in SCALES {
        for to in SCALES.into_iter().filter(|&to| to != from) {
            for width in WIDTHS {
                for style in STYLES {
                    for text in TEXTS {
                        let (mut doc, nodes) = page(from, width, style, text);
                        let before = shown(&doc, nodes);
                        SCALE.set(to);
                        if alone { doc.dpr = to } else { doc.set_environment(false, to, false, "en-US") }
                        doc.commit(400., 800.);
                        let now = shown(&doc, nodes);
                        let (fresh, nodes) = page(to, width, style, text);
                        let expected = shown(&fresh, nodes);
                        tried += 1;
                        other += usize::from(before != expected);
                        if let Some((now, expected)) = now.iter().zip(&expected).find(|(now, expected)| now != expected) {
                            wrong.push(format!(
                                "{from} to {to}, width {width}, {style:?}, {text:?}\n  shows    {now}\n  expected {expected}"
                            ));
                        }
                    }
                }
            }
        }
    }
    (wrong, tried, other)
}

#[test]
fn a_text_at_a_new_scale_is_the_one_of_a_new_document() {
    for alone in [false, true] {
        let (wrong, tried, other) = unsafe { differences(alone) };
        println!("scale alone: {alone}. {} wrong of {tried}, {other} look different at the new scale", wrong.len());
        assert!(other * 2 > tried, "SETUP: the scale has to change most of these pages, not {other} of {tried}");
        assert!(wrong.is_empty(), "{} of {tried}:\n{}", wrong.len(), wrong[..wrong.len().min(20)].join("\n"));
    }
}
