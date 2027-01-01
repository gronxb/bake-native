# attach.py <tree>: adds the probe as a test of each host type.
import sys; T=sys.argv[1]+'/native/rust/crates/'; P=sys.argv[2]+'/probe.rs'
def app(f,s): open(T+f,'a').write(s)
M=f'\n#[cfg(test)]\n#[path = "{P}"]\n#[allow(unsafe_op_in_unsafe_fn)]\nmod review_probe;\n'
open(T+'bake-core/tests/review_probe.rs','w').write('#![allow(unsafe_op_in_unsafe_fn)]\nmod support;\n'+M+'''
#[test] fn review_mock() { review_probe::run("mock", support::mock_doc, |d| vec![d.host.calls.len()]); }
#[test] fn review_callbacks() { review_probe::run("callbacks", || bake_core::doc::Doc::new(Default::default(), std::ptr::dangling_mut()), |_| vec![0]); }
''')
app('bake-abi/src/native_host_tests.rs',M+'''
#[test] fn review_ios() {
    let made = std::cell::RefCell::new(std::collections::HashMap::<usize, *mut MockHostConfig>::new());
    let new = || unsafe {
        let mock = Box::leak(Box::new(MockHostConfig::new()));
        let root = mock.root_view().0 as *mut c_void;
        let p: *mut MockHostConfig = mock;
        let doc = NativeDoc::new_with_host((*p).as_c_vtable(), root);
        made.borrow_mut().insert(std::ptr::from_ref(&*doc) as usize, p);
        doc
    };
    review_probe::run("ios", new, |d| { let m = made.borrow()[&(std::ptr::from_ref(d) as usize)]; vec![unsafe { (*m).calls.len() }] });
}
''')
app('bake-host-android/src/batch/tests.rs',M+'''
#[test] fn review_android() {
    review_probe::run("android", || bake_core::doc::Doc::new_with_host(Bridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT),
        |d| vec![d.host.sink.batches.len(), d.host.sink.events.len(), d.host.sink.transforms.len() + d.host.sink.opacities.len(), d.host.sink.services.calls.len()]);
}
''')
app('bake-wasm/src/host.rs','\n#[cfg(all(test, not(target_arch = "wasm32")))]\n'+M.split('\n',2)[2]+'''
#[cfg(all(test, not(target_arch = "wasm32")))]
#[test] fn review_studio() { review_probe::run("studio", || bake_core::doc::Doc::new_with_host(StudioHost, ()), |_| vec![0]); }
''')
