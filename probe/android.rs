
#[path = "ACCDIR/acc.rs"]
mod acc;
#[test]
fn acc_android() {
    let new = || bake_core::doc::Doc::new_with_host(Bridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT);
    acc::values("android", new);
    acc::taps("android", new);
    acc::calls("android", new, |doc| (doc.host.sink.events.iter().map(|e| format!("{e:?}")).collect(), String::new()));
}
