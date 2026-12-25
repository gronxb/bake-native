//! How often the matcher reads a child list. A count, so it is the same on each machine.

use super::element::READS;
use crate::{doc::Doc, node::Node, tags::Tag};
use bake_host::MockHostConfig;
use std::ptr::null_mut;

/// The document mounts a list of `count` rows under `rule`. Returns the reads and which rows have the rule's colour.
fn mount(rule: &str, count: usize) -> (usize, Vec<bool>) {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(&format!(".row {{ height: 1px }} {rule} {{ background-color: #ffff00 }}"));
        let list = doc.create_node(Tag::View);
        doc.set_class_list(list, "list");
        doc.insert_node(doc.root, list, null_mut());
        let rows: Vec<*mut Node> = (0..count)
            .map(|_| {
                let row = doc.create_node(Tag::View);
                doc.set_class_list(row, "row");
                doc.insert_node(list, row, null_mut());
                row
            })
            .collect();
        READS.set(0);
        doc.commit(400., 800.);
        (READS.get(), rows.iter().map(|&row| (*row).computed.background_color == 0xffffff00).collect())
    }
}

/// Twice the rows need at most `growth` times the reads: 2 when each row looks at the end of the list only, 4 when it
/// reads the list once. A search for the place of each sibling inside such a pass needs 8 times the reads.
#[test]
fn no_selector_searches_the_list_for_each_sibling() {
    type Rows = fn(usize, usize) -> bool;
    let rules: [(&str, usize, Rows); 12] = [
        (".row:first-child", 2, |i, _| i == 0),
        (".row:last-child", 2, |i, count| i == count - 1),
        (".row:first-of-type", 2, |i, _| i == 0),
        (".row:last-of-type", 2, |i, count| i == count - 1),
        (".row:nth-child(odd)", 4, |i, _| i % 2 == 0),
        (".row:nth-last-child(odd)", 4, |i, count| (count - i) % 2 == 1),
        (".row:nth-of-type(odd)", 4, |i, _| i % 2 == 0),
        (".row:nth-child(2 of .row)", 4, |i, _| i == 1),
        (".row + .row", 4, |i, _| i > 0),
        (".none ~ .row", 4, |_, _| false),
        (".row:has(~ .none)", 4, |_, _| false),
        // Each row asks the list again. To ask once for all rows, the answer has to be kept for one style pass.
        (".list:has(> .none) .row", 4, |_, _| false),
    ];
    let mut wrong = Vec::new();
    for (rule, growth, expected) in rules {
        let mut before = None;
        for count in [250, 500, 1000] {
            let (reads, coloured) = mount(rule, count);
            assert_eq!(coloured, (0..count).map(|i| expected(i, count)).collect::<Vec<_>>(), "{rule}, {count} rows");
            assert!(reads > 0, "{rule}: nothing was counted");
            // A few reads can be there for the list itself.
            if let Some(before) = before
                && reads > before * growth + 16
            {
                wrong.push(format!("{rule}: {before} reads, then {reads} for {count} rows"));
                break;
            }
            before = Some(reads);
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The boxes of `::before` and `::after` stand in the list, at its two ends, and no selector counts them.
#[test]
fn a_generated_box_beside_the_rows_takes_no_place() {
    for (rule, expected) in [
        (".row:first-child", [true, false, false]),
        (".row:nth-child(2)", [false, true, false]),
        (".row:last-child", [false, false, true]),
        (".row:nth-last-child(2)", [false, true, false]),
        (".row:first-of-type", [true, false, false]),
        (".row:last-of-type", [false, false, true]),
    ] {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.load_stylesheet(&format!(
                ".list::before, .list::after {{ content: ''; height: 1px }} {rule} {{ background-color: #ffff00 }}"
            ));
            let list = doc.create_node(Tag::View);
            doc.set_class_list(list, "list");
            doc.insert_node(doc.root, list, null_mut());
            let rows = [(); 3].map(|_| {
                let row = doc.create_node(Tag::View);
                doc.set_class_list(row, "row");
                doc.insert_node(list, row, null_mut());
                row
            });
            // The second pass matches the rows again, with the boxes there from its start.
            for pass in 1..=2 {
                doc.commit(400., 800.);
                let boxes: Vec<bool> = (*list).children.iter().map(|&c| (*c).is_generated()).collect();
                assert_eq!(boxes, [true, false, false, false, true], "{rule}, pass {pass}");
                let coloured = rows.map(|row| (*row).computed.background_color == 0xffffff00);
                assert_eq!(coloured, expected, "{rule}, pass {pass}");
                for row in rows {
                    doc.set_class_list(row, "row again");
                }
            }
        }
    }
}
