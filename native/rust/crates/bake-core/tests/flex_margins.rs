mod support;
use bake_core::tags::Tag;
#[test]
fn flex_child_margin_contributes_to_intrinsic_size() {
    // Chromium 159.0.8154.6, viewport 400 by 800. Main-axis extent and each child’s offset and extent.
    compare(
        include_str!("fixtures/flex-margins-chromium.tsv"),
        25,
        false,
    );
}

#[test]
fn column_basis_preserves_nested_content_and_automatic_minimum() {
    compare(
        include_str!("fixtures/flex-column-basis-chromium.tsv"),
        20,
        true,
    );
}

fn compare(rows: &str, count: usize, nested: bool) {
    let mut failures = Vec::new();
    let mut checks = 0;
    for line in rows.lines() {
        let mut fields = line.split('\t');
        let name = fields.next().unwrap();
        let css = fields.next().unwrap();
        let expected: Vec<f32> = fields.map(|s| s.parse().unwrap()).collect();
        unsafe {
            let mut doc = support::mock_doc();
            doc.dpr = 1.;
            doc.load_stylesheet(&format!("body{{margin:0}}{css}"));
            let root = doc.root;
            let mut add = |parent, class: &str| {
                let n = doc.create_node(Tag::View);
                doc.set_class_list(n, class);
                doc.insert_node(parent, n, std::ptr::null_mut());
                n
            };
            let wrap = add(root, "wrap");
            let outer = add(wrap, "outer");
            let first = add(outer, "first");
            let second = add(outer, "second");
            if nested {
                add(second, "inside");
            }
            doc.commit(400., 800.);
            let [p, a, b] = [outer, first, second].map(|n| doc.node_rect(n));
            let got = if name.starts_with("row") {
                [p.w, a.x - p.x, a.w, b.x - p.x, b.w]
            } else {
                [p.h, a.y - p.y, a.h, b.y - p.y, b.h]
            };
            if got.as_slice() != expected.as_slice() {
                failures.push((name, got, expected));
            }
            checks += 1;
        }
    }
    assert_eq!(checks, count);
    assert!(failures.is_empty(), "{failures:?}");
}
