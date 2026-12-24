use bake_host_gpui::{BakeDesktopHost, ModuleDefinition};
use std::time::{Duration, Instant};

fn greeting() -> ModuleDefinition {
    ModuleDefinition::new("Greeting")
        .function("hello", || Ok("Hello from desktop"))
        .function("repeat", |text: String, upper: bool| {
            Ok(if upper { text.to_uppercase() } else { text })
        })
        .async_function("fetchUser", |id: String| async move {
            tokio::time::sleep(Duration::from_millis(1)).await;
            if id.is_empty() {
                Err("missing id".to_owned())
            } else {
                Ok(id)
            }
        })
}

#[test]
fn calls_registered_functions_and_rejects_bad_arguments_in_hermes() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.register_module(greeting()).unwrap();
    host.register_module(ModuleDefinition::new("Inventory").function("count", || Ok(3)))
        .unwrap();
    let js = br#"
        if ('native' in globalThis) throw Error('global native must not exist');
        if (globalThis.__bnAllowedModules.includes('Missing') || globalThis.__bnAllowedMethods.Greeting.includes('unknown') || !globalThis.__bnAllowedMethods.Greeting.includes('hello')) throw Error('wrong members');
        if (__bn.invokeModule('Platform', 'info', []).backend !== 'gpui' || __bn.invokeModule('Inventory', 'count', []) !== 3) throw Error('wrong fallback');
        if (__bn.invokeModule('Greeting', 'hello', []) !== 'Hello from desktop' || __bn.invokeModule('Greeting', 'repeat', ['abc', true]) !== 'ABC') throw Error('sync');
        for (const invalid of [() => __bn.invokeModule('Greeting', 'hello', [1]), () => __bn.invokeModule('Greeting', 'repeat', [42, true]), () => __bn.invokeModule('Greeting', 'repeat', ['abc'])]) {
            let rejected = false;
            try { invalid() } catch (e) { rejected = e.message.includes('E_ARGUMENT') }
            if (!rejected) throw Error('bad arguments');
        }
        __bn.invokeModule('Greeting', 'fetchUser', ['42']).then(id => console.log('user ' + id));
        __bn.invokeModule('Greeting', 'fetchUser', ['']).catch(e => console.log('error ' + e.message));
        __bn.invokeModule('Greeting', 'fetchUser', [42]).catch(e => console.log('invalid ' + e.code));
    "#;
    host.boot_hermes_and_eval(js, "modules.js").unwrap();
    wait_for_logs(
        &mut host,
        &["user 42", "error missing id", "invalid E_ARGUMENT"],
    );
    assert!(host.register_module(ModuleDefinition::new("Late")).is_err());
}

#[test]
fn native_errors_stay_catchable_and_the_runtime_keeps_working() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    let module = ModuleDefinition::new("Failure")
        .function("fail", |message: String| Err::<bool, _>(message))
        .async_function("reject", |message: String| async move {
            Err::<bool, _>(message)
        })
        .function("alive", || Ok(true));
    host.register_module(module).unwrap();
    host.boot_hermes_and_eval(
        br#"
        function check(msg, code) {
            let caught;
            try { __bn.invokeModule('Failure', 'fail', [msg]) } catch (error) { caught = error }
            if (!(caught instanceof Error) || caught.code !== code || caught.message !== msg)
                throw Error('bad sync error: ' + caught + ' code=' + (caught && caught.code));
            __bn.invokeModule('Failure', 'reject', [msg]).catch(error => {
                if (error instanceof Error && __bn.invokeModule('Failure', 'alive', []))
                    console.log(code + ' -> ' + error.code + ' ' + error.message);
            });
        }
        check('E_DENIED: denied', 'E_DENIED');
        check('offline', 'E_NATIVE');
        "#,
        "errors.js",
    )
    .unwrap();
    wait_for_logs(
        &mut host,
        &[
            "E_DENIED -> E_DENIED denied",
            "E_NATIVE -> E_NATIVE offline",
        ],
    );
}

#[test]
#[cfg(panic = "unwind")]
fn unwinding_module_code_does_not_cross_ffi_or_abandon_a_promise() {
    use bake_host_gpui::DesktopModuleResult;
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    fn fail() -> Result<bool, String> {
        panic!("module failed")
    }
    let module = ModuleDefinition::new("Failure")
        .function("sync", fail)
        .async_function("future", || async { fail() })
        .async_function("start", || std::future::ready(fail()))
        .raw_function("worker", |id, _, host| {
            host.run_blocking(id, || panic!("worker failed"));
            DesktopModuleResult::AsyncPending
        });
    host.register_module(module).unwrap();
    host.boot_hermes_and_eval(
        br#"
        try { __bn.invokeModule('Failure', 'sync', []) } catch (e) { console.log("sync " + e.code) }
        __bn.invokeModule('Failure', 'future', []).catch(e => console.log("future " + e.code));
        __bn.invokeModule('Failure', 'start', []).catch(e => console.log("start " + e.code));
        __bn.invokeModule('Failure', 'worker', []).catch(e => console.log("worker " + e.code));
        "#,
        "panics.js",
    )
    .unwrap();
    wait_for_logs(
        &mut host,
        &[
            "sync E_NATIVE",
            "future E_NATIVE",
            "start E_NATIVE",
            "worker E_NATIVE",
        ],
    );
}

#[test]
fn modules_are_scoped_to_the_host_and_cannot_replace_an_existing_registration() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.register_module(greeting()).unwrap();
    assert!(
        host.register_module(ModuleDefinition::new("Greeting"))
            .is_err()
    );
    host.boot_hermes_and_eval(br#"__bn.invokeModule('Greeting', 'hello', [])"#, "registered.js")
        .unwrap();
    let mut other = BakeDesktopHost::new(300.0, 200.0, 1.0);
    other
        .boot_hermes_and_eval(br#"if (globalThis.__bnAllowedModules.includes('Greeting')) throw Error('leak')"#, "other.js")
        .unwrap();
}

#[test]
fn invalid_or_ambiguous_declarations_are_rejected() {
    for name in ["", "greeting", "Hello.World", "$views"] {
        assert!(std::panic::catch_unwind(|| ModuleDefinition::new(name)).is_err());
    }
    for method in ["hello", "then", "toJSON", "onChange", ""] {
        assert!(std::panic::catch_unwind(|| greeting().function(method, || Ok(0))).is_err());
    }
}

#[test]
fn registry_members_preserve_constants_events_and_calls_alongside_a_host_handler() {
    use bake_host_gpui::{DesktopModuleResult, JsiValue};
    use std::sync::Arc;
    let module = ModuleDefinition::new("Audio")
        .constant("onBattery", JsiValue::Bool(true))
        .raw_function("onStatus", |_, args, host| {
            if matches!(args, [JsiValue::Bool(true)]) {
                host.emit_host_event("Audio.onStatus", JsiValue::from("playing"));
            }
            DesktopModuleResult::Sync(Ok(JsiValue::Null))
        })
        .raw_function("play", |id, args, host| {
            let track = args[0].clone();
            let caller = std::thread::current().id();
            host.run_blocking(id, move || {
                if std::thread::current().id() == caller {
                    return Err("on JS thread".into());
                }
                Ok(track)
            });
            DesktopModuleResult::AsyncPending
        });
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.register_module(module).unwrap();
    host.set_module_handler(Arc::new(|_, module, method, _, _| match (module, method) {
        ("Window", "title") => DesktopModuleResult::Sync(Ok(JsiValue::from("Player"))),
        _ => DesktopModuleResult::Unhandled,
    }));
    host.boot_hermes_and_eval(br#"
        if (globalThis.__bnAllowUnregisteredModules !== true) throw Error('custom handler flag missing');
        if (__bn.invokeModule('Window', 'title', []) !== 'Player') throw Error('handler unavailable');
        if (globalThis.__bnModuleConstants.Audio.onBattery !== true)
          throw Error('constant unavailable');
        globalThis.__bnHostEvent = (name, payload) => console.log(name + ' ' + payload);
        __bn.invokeModule('Audio', 'onStatus', [true]);
        __bn.invokeModule('Audio', 'play', ['track']).then(value => console.log('played ' + value));
    "#, "registry.js").unwrap();
    wait_for_logs(&mut host, &["Audio.onStatus playing", "played track"]);
}

fn wait_for_logs(host: &mut BakeDesktopHost, expected: &[&str]) {
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        host.drain_host_commands();
        if expected
            .iter()
            .all(|line| host.logs().iter().any(|(_, msg)| msg == line))
        {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "unsettled calls: {:?}",
            host.logs()
        );
        std::thread::sleep(Duration::from_millis(1));
    }
}

/// A cleanup of a page that closes gives a slow write to a module, and the write ends after the host is gone (#715).
#[test]
fn a_write_that_a_cleanup_starts_is_finished_after_the_close() {
    let file = std::env::temp_dir().join(format!("bake-close-write-{}", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let target = file.clone();
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    let module = ModuleDefinition::new("Store").async_function("write", move |text: String| {
        let target = target.clone();
        async move {
            tokio::time::sleep(Duration::from_millis(400)).await;
            std::fs::write(target, text).map_err(|e| e.to_string())?;
            Ok(true)
        }
    });
    host.register_module(module).unwrap();
    // `host-runtime.js` sets `__bakeEnd` in an app.
    host.boot_hermes_and_eval(
        br#"globalThis.__bakeEnd = () => { __bn.invokeModule('Store', 'write', ['whole draft']); };"#,
        "close.js",
    )
    .unwrap();
    drop(host);
    assert!(!file.exists(), "the close does not wait for it");
    let start = Instant::now();
    while !file.exists() && start.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    std::thread::sleep(Duration::from_millis(50));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "whole draft");
    let _ = std::fs::remove_file(&file);
}
