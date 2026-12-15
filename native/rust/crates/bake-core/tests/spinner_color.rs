//! A spinner (RN `ActivityIndicator`, `bake-spinner`) draws in its CSS `color`, inherited like
//! text: the host gets it as a text view's meta with no text, as a text field gets its text style.
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style::AppliedTextMeta;
use bake_core::tags::Tag;
use std::collections::HashMap;
use std::ffi::c_void;

#[derive(Default)]
struct State {
    next_view: usize,
    colors: HashMap<usize, u32>,
    calls: usize,
}

unsafe extern "C" fn create(ctx: *mut c_void, _: u32) -> *mut c_void {
    let st = unsafe { &mut *ctx.cast::<State>() };
    st.next_view += 1;
    st.next_view as *mut c_void
}

unsafe extern "C" fn set_text(ctx: *mut c_void, view: *mut c_void, _: *const u8, len: usize, meta: *const AppliedTextMeta) {
    let st = unsafe { &mut *ctx.cast::<State>() };
    assert_eq!(len, 0, "a spinner has no text");
    st.colors.insert(view as usize, unsafe { (*meta).argb });
    st.calls += 1;
}

#[test]
fn a_spinner_gets_its_own_and_its_inherited_color() {
    let mut state = State::default();
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (&raw mut state).cast(),
            create_view: Some(create),
            set_text: Some(set_text),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(".page { color: #2563eb; } .red { color: #dc2626; }");
        let page = doc.create_node(Tag::View);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        let inherited = doc.create_node(Tag::ActivityIndicator);
        doc.insert_node(page, inherited, std::ptr::null_mut());
        let own = doc.create_node(Tag::ActivityIndicator);
        doc.set_class_list(own, "red");
        doc.insert_node(page, own, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let color = |n: *mut bake_core::node::Node| state.colors.get(&((*n).view as usize)).copied();
        assert_eq!(color(inherited), Some(0xFF25_63EB));
        assert_eq!(color(own), Some(0xFFDC_2626));

        // An unchanged color is not sent again; a new one is.
        let calls = state.calls;
        doc.commit(390.0, 844.0);
        assert_eq!(state.calls, calls);
        doc.set_class_list(own, "");
        doc.commit(390.0, 844.0);
        assert_eq!(color(own), Some(0xFF25_63EB));
    }
}
