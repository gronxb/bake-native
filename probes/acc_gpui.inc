const NAME: &str = "desktop.tsv";
include!("acc_common.inc");
/// Each piece that the painter draws, its color and its layers, by the real functions of the painter.
#[test]
fn acc_gpui() {
    let mut out = String::new();
    for c in cases() { unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let nodes = grow!(&mut *doc, root, c);
        for (k, step) in c.steps.iter().enumerate() {
            for (i, st) in step { doc.set_attr(nodes[*i], "style", Some(st)); }
            doc.commit(390., 844.);
            let rec = record(&doc, nodes[c.par]);
            let whole = TextPaintParams::of_record(&rec, gpui::Bounds::default(), None, None).unwrap();
            let mut put = |p: &TextPaintParams<'_>| {
                let layers: Vec<String> = layers!(p).map(|s| format!("{},{},{},{:08x}", s.x, s.y, s.blur, rgba_to_argb_u32(s.color))).collect();
                writeln!(out, "{}\t{k}\t{}\t{:08x}\t{}", c.id, p.text, p.color_argb, layers.join(";")).unwrap();
            };
            match whole.pieces() { Some(ps) => ps.for_each(|p| put(&p)), None => put(&whole) }
        }
    } }
    save(out, 0);
}
