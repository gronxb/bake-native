//! Mirror the commit benchmark's tree, no-op text host and padding stream.
//! A column cache miss writes its text children during final layout. Counting
//! those writes excludes measures, row positioning and unrelated allocations.
use crate::doc::{Doc, DocHooks};
use crate::node::Node;
use crate::style_keys::{StyleKey, UNIT_POINT};
use crate::tags::Tag;
use bake_host::MockHostConfig;
use std::ffi::c_void;
use std::ptr::null_mut;
use taffy::NodeId;

const CSS: &str = "
.list { width: 390px; padding: 7.3px }
.row  { display: flex; flex-direction: row; gap: 6.7px; margin: 2.4px 3.7px; padding: 5.3px 7.89px }
.dot  { width: 24.5px; height: 24.5px; margin: 1.3px }
.col  { display: flex; flex-direction: column; gap: 2.4px; flex: 1; padding: 1.3px }
.lh   { font-size: 13.12px; line-height: 1.4 }
.lh2  { font-size: 16px; line-height: 1.5 }
.abs  { position: absolute; top: 2.4px; right: 3.7px; width: 8px; height: 8px }
";

unsafe extern "C" fn measure(
    _: *mut c_void,
    _: *const u8,
    len: usize,
    font_size: f32,
    _: u16,
    _: u8,
    _: f32,
    width: *mut f32,
    height: *mut f32,
) {
    // All strings in the fixture are ASCII.
    unsafe {
        *width = len as f32 * font_size * 0.5;
        *height = font_size * 1.25;
    }
}

struct Rows {
    doc: Box<Doc<MockHostConfig>>,
    rows: Vec<*mut Node>,
    first_lines: Vec<NodeId>,
}

impl Rows {
    fn new(dpr: f32, count: usize, extra_css: &str, third_line: bool) -> Self {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let mut rows = Vec::new();
        let mut first_lines = Vec::new();
        unsafe {
            doc.set_environment(false, dpr, false, "en");
            doc.set_hooks(DocHooks {
                measure_text: Some(measure),
                ..DocHooks::default()
            });
            doc.load_stylesheet(&format!("{CSS}\n{extra_css}"));
            let root = doc.root;
            let mut add = |parent, class: &str, text: Option<&str>| {
                let n = doc.create_baked_node(if text.is_some() { Tag::Text } else { Tag::View });
                doc.set_class_list(n, class);
                doc.insert_node(parent, n, null_mut());
                if let Some(text) = text {
                    doc.set_text(n, text);
                }
                n
            };
            let list = add(root, "list", None);
            for _ in 0..count {
                let row = add(list, "row", None);
                rows.push(row);
                add(row, "dot", None);
                let col = add(row, "col", None);
                let first = add(col, "lh", Some("Order 1204 was updated by "));
                first_lines.push((*first).layout_id);
                add(col, "lh2", Some("Second line"));
                if third_line {
                    add(col, "lh", Some("Third line"));
                }
                add(row, "abs", None);
            }
        }
        doc.layout.tree.track_written = true;
        Self {
            doc,
            rows,
            first_lines,
        }
    }

    fn edit(&mut self, padding: f64) -> usize {
        self.doc.layout.tree.written.clear();
        unsafe {
            for &row in &self.rows {
                self.doc
                    .set_style(row, StyleKey::PaddingTop, padding, UNIT_POINT);
            }
            self.doc.commit(390.0, 844.0);
        }
        self.doc.host.calls.clear();
        let written = &self.doc.layout.tree.written;
        self.first_lines
            .iter()
            .filter(|id| written.contains(id))
            .count()
    }
}

#[test]
fn two_hundred_rows_reuse_every_text_column() {
    let mut rows = Rows::new(3.0, 200, "", false);
    assert_eq!(rows.edit(5.3), 200);
    let misses = rows.edit(6.7);
    eprintln!("3x 5.3 -> 6.7, column misses {misses}/200");
    assert_eq!(misses, 0);
}

#[test]
fn seeded_column_misses_by_scale() {
    let mut results = Vec::new();
    for dpr in [1.0, 1.25, 1.5, 2.0, 2.625, 3.0, 3.5, 4.0] {
        for (name, css, third, steps) in [
            ("original", "", false, 10),
            ("fine", "", false, 1000),
            ("bottom", ".row {padding-bottom:2.4px}", false, 1000),
            ("border", ".row {border-top:1px solid black}", false, 1000),
            ("children", "", true, 1000),
            (
                "mixed",
                ".row {padding-bottom:2.4px;border-top:1px solid black}",
                true,
                1000,
            ),
        ] {
            // Each row receives the same edit. Use one representative row
            // for the sweep and the full 200 for the benchmark pair above.
            let mut rows = Rows::new(dpr, 1, css, third);
            let mut seed = 20261222_u64;
            let mut next = || {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                ((seed % (12 * steps)) as f64 + 1.0) / steps as f64
            };
            let mut missed = 0;
            let mut pairs = 0;
            while pairs < 150 {
                let (a, b) = (next(), next());
                if a == b {
                    continue;
                }
                rows.edit(a);
                missed += rows.edit(b);
                pairs += 1;
            }
            eprintln!("{dpr}x {name}, column misses {missed}/150");
            results.push((dpr, name, missed));
        }
    }
    assert!(
        results.iter().all(|&(_, _, misses)| misses == 0),
        "{results:?}"
    );
}
