
#[path = "ACCDIR/acc.rs"]
mod acc;
#[test]
fn acc_ios() {
    use std::cell::Cell;
    let last: Cell<*mut MockHostConfig> = Cell::new(null_mut());
    let new = || unsafe {
        let mock = Box::into_raw(Box::new(MockHostConfig::new()));
        last.set(mock);
        let root = (*mock).root_view().0 as *mut c_void;
        NativeDoc::new_with_host((*mock).as_c_vtable(), root)
    };
    acc::values("ios", new);
    acc::taps("ios", new);
    acc::calls("ios", new, |_| unsafe {
        let m = &*last.get();
        (m.calls.iter().map(|c| format!("{c:?}")).collect(),
         format!("heights={} ranges={} scrolls={} refresh={}", m.page_heights.len(), m.scroll_ranges.len(), m.scroll_events.len(), m.refresh_calls.len()))
    });
}
