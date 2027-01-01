
static ORIGIN: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
unsafe extern "C" fn acc_origin(_: *mut c_void, x: *mut f32, y: *mut f32) { ORIGIN.fetch_add(1, std::sync::atomic::Ordering::Relaxed); unsafe { (*x, *y) = (0., 0.) } }
/// Acceptance probe: every function of the bridge is counted, and so is what the core asks of the host.
#[test]
fn acc_calls() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let env = JsiEnvC { root_window_origin: Some(acc_origin), ..Default::default() };
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
    let geometry = include_str!("../../../../../packages/core/src/signal/geometry.js").replace("export function", "function");
    eval(&rt, &format!("{geometry}\nglobalThis.readerOf = createGeometryReader;"));
    eval(&rt, r#"
        var b = __bn, n = 0, c = {}, root = { id: 0, handle: b.root(), parent: null }, nodes = new Map([[0, root]]), byKey = new Map([[b.key(root.handle), root]]);
        Object.keys(b).forEach(function (k) { c[k] = typeof b[k] !== "function" ? b[k] : function () { n++; return b[k].apply(b, arguments); }; });
        function add(id, kind, up, s, t) { var h = b.create(kind); b.attr(h, "style", s); if (t) b.text(h, t); b.insert(up.handle, h); var r = { id: id, handle: h, parent: up }; nodes.set(id, r); byKey.set(b.key(h), r); return r; }
        var p = add(1, 1, root, "position:relative;width:60px"); for (var i = 2; i < 302; i++) add(i, 1, p, "", "abcd ab ");
        var turned = add(400, 0, root, "transform:translate(1px,2px);width:50px;height:50px"), m = add(401, 9, turned, "position:fixed;inset:0;width:100%;height:100%"); add(402, 0, m, "position:fixed;left:3px;top:8px;width:5px;height:5px");
        b.showModal(m.handle); b.commit();
        var reader = readerOf({ bn: c, nodes: nodes, byKey: byKey, rootRec: root });
    "#);
    for (what, from, to) in [("one box", 1, 2), ("one fixed box in a Modal", 402, 403), ("300 spans", 2, 302)] {
        let (host, origin) = (now(&raw mut *doc).host.calls.len(), ORIGIN.load(std::sync::atomic::Ordering::Relaxed));
        let got = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| rt.eval_bundle(format!("n = 0; for (var i = {from}; i < {to}; i++) reader.readElementGeometry(i); if (n !== {to} - {from}) throw Error('calls ' + n);").as_bytes(), "x.js")));
        println!("CALLS {what}: reads {} each one call into the core {:?}, host commands {}, window origin asked {}", to - from, matches!(got, Ok(Ok(_))), now(&raw mut *doc).host.calls.len() - host, ORIGIN.load(std::sync::atomic::Ordering::Relaxed) - origin);
    }
}
