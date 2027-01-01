#[cfg(test)]
mod acc_abi {
    use super::*;
    use crate::native_host::*;
    use bake_host::MockHostConfig;
    use std::cell::RefCell;
    use std::fmt::Write;
    const NAME: &str = "ios.tsv";
    include!("acc_common.inc");
    thread_local!(static SEEN: RefCell<Vec<(usize, String)>> = const { RefCell::new(Vec::new()) });
    unsafe extern "C" fn record(_: Ptr, v: Ptr, _: Str, _: usize, _: u8, spec: Str, len: usize, _: u8, _: f32) {
        let spec = unsafe { std::slice::from_raw_parts(spec.cast::<u8>(), len) };
        SEEN.with_borrow_mut(|c| c.push((v as usize, String::from_utf8(spec.to_vec()).unwrap())));
    }
    /// What each paragraph view was last told, as an iOS view keeps it.
    #[test]
    fn acc_abi() {
        let (mut out, mut told) = (String::new(), 0);
        for c in cases() {
            let mut mock = MockHostConfig::new();
            let root = mock.root_view().0 as Ptr;
            mock.with_c_vtable(|table| unsafe {
                let doc = bake_native_doc_new(table, root);
                let style = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
                let nodes = grow!(doc, bake_native_doc_root(doc), c);
                let mut kept = String::new();
                for (k, step) in c.steps.iter().enumerate() {
                    for (i, st) in step { (*doc).set_attr(nodes[*i], "style", Some(st)); }
                    bake_native_doc_commit(doc, 390., 844.);
                    bake_native_doc_apply_effects(doc, style, 1., None, None, Some(record));
                    let view = (*nodes[c.par]).view as usize;
                    for (v, s) in SEEN.take() { if k > 0 { told += 1; } if v == view { kept = s; } }
                    writeln!(out, "{}\t{k}\t{kept}", c.id).unwrap();
                }
                bake_native_doc_free(doc);
                bake_native_style_free(style);
            });
        }
        save(out, told);
    }
}
