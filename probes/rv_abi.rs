#[cfg(test)]
mod rv_tests {
    use super::*;
    use crate::native_host::*;
    use bake_host::MockHostConfig;
    use std::cell::RefCell;
    thread_local!(static SEEN: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) });
    unsafe extern "C" fn record(_: Ptr, _: Ptr, _: Str, _: usize, _: u8, spec: Str, len: usize, _: u8, _: f32) {
        let spec = unsafe { std::slice::from_raw_parts(spec.cast::<u8>(), len) };
        SEEN.with_borrow_mut(|c| c.push(String::from_utf8(spec.to_vec()).unwrap()));
    }
    /// How many texts got new typography, and the first of them.
    unsafe fn told(doc: *mut NativeDoc, style: *mut NativeStyle) -> String {
        unsafe { bake_native_doc_apply_effects(doc, style, 1., None, None, Some(record)) };
        let seen = SEEN.take();
        format!("{} {:?}", seen.len(), seen.first())
    }
    #[test]
    fn rv_abi() {
        for runs in [false, true] { for shadow in ["", "text-shadow: 0 1px", "text-shadow: 0 1px lime"] { for own in [true, false] { for slow in [false, true] {
            let mut mock = MockHostConfig::new();
            let root = mock.root_view().0 as Ptr;
            mock.with_c_vtable(|table| unsafe {
                let doc = bake_native_doc_new(table, root);
                let style = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
                let c = if runs { ".r" } else { ".t" };
                let t = if slow { "transition: color 200ms linear;" } else { "" };
                (*doc).load_stylesheet(&format!(".a {c} {{ color: red }} .b {c} {{ color: blue }} .r {{ {t} }} .t {{ {t} {} }} .box {{ {} }}", if own { shadow } else { "" }, if own { "" } else { shadow }));
                let o = (*doc).create_node(Tag::View);
                (*doc).set_class_list(o, "box a");
                (*doc).insert_node(bake_native_doc_root(doc), o, std::ptr::null_mut());
                for i in 0..10 {
                    let n = (*doc).create_node(Tag::Text);
                    (*doc).set_class_list(n, "t");
                    if runs {
                        for class in ["", "r"] {
                            let run = (*doc).create_node(Tag::Text);
                            (*doc).set_class_list(run, class);
                            (*doc).set_text(run, &format!("T{i}"));
                            (*doc).insert_node(n, run, std::ptr::null_mut());
                        }
                    } else {
                        (*doc).set_text(n, &format!("T{i}"));
                    }
                    (*doc).insert_node(o, n, std::ptr::null_mut());
                }
                bake_native_doc_commit(doc, 390., 844.);
                let mut row = format!("ABI runs only {runs} [{shadow}] own {own} slow {slow}: first {}", told(doc, style));
                (*doc).set_class_list(o, "box b");
                bake_native_doc_commit(doc, 390., 844.);
                row += &format!(", recolor {}", told(doc, style));
                for now in [0., 50., 100., 150., 200.] { bake_native_doc_tick_motion(doc, now); row += &format!(", frame {now} {}", told(doc, style)); }
                println!("{row}");
                bake_native_doc_free(doc);
                bake_native_style_free(style);
            });
        } } } }
    }
}
