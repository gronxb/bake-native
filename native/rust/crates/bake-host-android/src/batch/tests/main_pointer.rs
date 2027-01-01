use super::*;

#[path = "../../../../bake-core/tests/support/main_pointer.rs"]
#[allow(unsafe_op_in_unsafe_fn)]
mod main_pointer;

#[test]
fn an_android_phone_answers_for_touch() {
    let new = || bake_core::doc::Doc::new_with_host(Bridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT);
    main_pointer::check(new, false);
}
