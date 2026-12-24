//! An app's Intl library with its own copy of `jsi.cpp`, as Android apps have it, tested on macOS: opened
//! by the runtime's own loader (`native/jsi/bake_jsi_web.cpp`). A stand-in takes the place of FormatJS.
//! The loader keeps the first library of a process, so every library runs in its own process: the
//! test starts itself again with `BAKE_APP_INTL_LIB` and the script of the case.
#![cfg(target_os = "macos")]

use std::path::{Path, PathBuf};
use std::process::Command;

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};

const HOST_JSI: &str = "f7b0b8632a92";

fn in_repository(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(path)
}

/// Compiles the stand-in with `defines`. Nothing may stay undefined except system symbols: the link
/// fails if the library needs a JSI symbol of the host.
fn stand_in(name: &str, defines: &[&str]) -> PathBuf {
    let out = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("lib{name}.dylib"));
    let vendor = in_repository("../../../../packages/cli/vendor/jsi");
    let output = Command::new("xcrun")
        .args(["--sdk", "macosx", "clang++", "-std=c++17", "-O1", "-shared", "-fvisibility=hidden", "-DJSI_EXPORT="])
        .args(["-mmacosx-version-min=14.0", "-Wall", "-Wextra", "-Werror", "-Wno-unused-parameter"])
        .args(defines)
        .arg("-I").arg(in_repository("../../../../packages/cli/native/intl"))
        .arg("-I").arg(in_repository("../../../jsi"))
        .arg("-isystem").arg(&vendor)
        .arg(in_repository("tests/fixtures/intl_stand_in.cpp"))
        .arg(vendor.join("jsi/jsi.cpp"))
        .arg("-o").arg(&out)
        .output()
        .expect("xcrun clang++");
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    out
}

/// Runs `script` in a new process whose runtime loads `library`. The error is the process output.
fn run(library: &Path, script: &str) -> Result<(), String> {
    run_in_runtimes(library, script, 1)
}

/// The same, in `runtimes` runtimes of that process: each one is closed before the next one opens.
fn run_in_runtimes(library: &Path, script: &str, runtimes: usize) -> Result<(), String> {
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "script_of_a_case", "--ignored", "--nocapture"])
        .env("BAKE_APP_INTL_LIB", library)
        .env("BAKE_INTL_SCRIPT", script)
        .env("BAKE_INTL_RUNTIMES", runtimes.to_string())
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&output.stdout).into_owned() + &String::from_utf8_lossy(&output.stderr);
    let all_ran = text.contains(&format!("CASE ran in {runtimes} runtimes")) && text.contains("1 passed");
    if output.status.success() && all_ran { Ok(()) } else { Err(text) }
}

#[test]
#[ignore = "started by the other tests of this file"]
fn script_of_a_case() {
    let Ok(script) = std::env::var("BAKE_INTL_SCRIPT") else { return };
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(20));
        eprintln!("CASE hangs");
        std::process::exit(1);
    });
    let env = JsiEnvC { platform_os: c"macos".as_ptr(), ..Default::default() };
    let runtimes: usize = std::env::var("BAKE_INTL_RUNTIMES").unwrap().parse().unwrap();
    for _ in 0..runtimes {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390.0, 844.0, 2.0) };
        rt.eval_bundle(script.as_bytes(), "case.js").unwrap();
        drop(rt);
    }
    println!("CASE ran in {runtimes} runtimes");
}

const ERRORS: &str = r#"
__bnPrepareIntl('1', ['ko'], ['Locale']);
var L = Intl.Locale;
function caught(f) { try { f(); } catch (e) { return { e: e }; } throw new Error('CASE nothing thrown'); }
function is(name, f, type, message) {
  var e = caught(f).e;
  if (!(e instanceof type) || e.name !== type.name || e.message !== message) throw new Error('CASE ' + name + ': ' + e);
}
function same(name, got, want) { if (got !== want) throw new Error('CASE ' + name + ': ' + String(got)); }
is('range', L.throwRange, RangeError, 'bad locale');
is('type', L.throwType, TypeError, 'bad receiver');
is('plain', L.throwPlain, Error, 'Expected plural locale JSON');
is('std', L.throwStd, Error, 'Exception in HostFunction: std text');
var own = Object.freeze({ code: 1 });
same('own object', caught(function () { L.throwValue(own); }).e, own);
same('number', caught(function () { L.throwValue(7); }).e, 7);
var fromJs = new RangeError('from js');
same('callback', caught(function () { L.callBack(function () { throw fromJs; }); }).e, fromJs);
is('nested', function () { L.callBack(function () { L.callBack(L.throwRange); }); }, RangeError, 'bad locale');
is('replaced', function () { L.replaceError(function () { throw fromJs; }); }, RangeError, 'replaced');
same('record', L.readRecord(L.makeRecord()), 42);
is('no record', function () { L.readRecord({}); }, Error, 'Invalid record');
is('late', L.makeThrower(), RangeError, 'late');
same('an app names no library', L.libraryFile(''), 'libbakeapp-intl.so');
same('a feature names its own', L.libraryFile('libcheck-out+2_intl.so'), 'libcheck-out+2_intl.so');
['libc.so', 'libhermesvm.so', 'lib_intl.so', '/data/libx_intl.so', '../libx_intl.so', 'libx_intl.so.1', 'libx_intl.so\0', 'x_intl.so'].forEach(function (name) {
  is('file ' + name, function () { L.libraryFile(name); }, Error, '"' + name + '" is not the name of a feature\'s Intl library (lib<prefix>_intl.so)');
});
same('an app without a library', L.findLibrary(''), undefined);
var noLibrary = 'This app has no libx_intl.so, the Intl library of the feature. Use the package that `bake package android` built with this bundle', inner;
Error.prepareStackTrace = function () {
  Error.prepareStackTrace = undefined;
  inner = caught(function () { L.findLibrary('libx_intl.so'); }).e;
  return 'the page made this stack';
};
is('no library', function () { L.findLibrary('libx_intl.so'); }, Error, noLibrary);
same('asked again while the error is made', String(inner && inner.message), noLibrary);
for (var i = 0; i < 10000; i++) if (!(caught(L.throwRange).e instanceof RangeError)) throw new Error('CASE repeat ' + i);
"#;

#[test]
fn errors_of_the_library_keep_their_type_and_message() {
    let (with, without) = std::thread::scope(|s| {
        let without = s.spawn(|| stand_in("intl_without_wrapper", &["-DSTAND_IN_WITHOUT_WRAPPER"]));
        (stand_in("intl_with_wrapper", &[]), without.join().unwrap())
    });
    run(&with, ERRORS).unwrap();
    // The control: the same library without the wrapper must fail these cases.
    let error = run(&without, ERRORS).unwrap_err();
    assert!(error.contains("CASE range: Error: Exception in HostFunction: bad locale"), "{error}");
    // An error while the library installs itself also reaches the app unchanged.
    run(&with, r#"
      __bnPrepareIntl('2', ['ko'], ['Locale']);
      var got; try { Intl.Locale; } catch (e) { got = e; }
      if (!(got instanceof RangeError) || got.message !== 'Rebuild the host for this version') throw new Error('CASE ' + got);
    "#).unwrap();
}

/// The first error of a runtime stores a function in it. Closing the runtime must free that function
/// before the heap it lives in, and the next runtime needs one of its own: the library stays loaded.
#[test]
fn a_runtime_closes_after_an_error_and_the_next_one_starts_clean() {
    let library = stand_in("intl_many_runtimes", &[]);
    run_in_runtimes(&library, r#"
      __bnPrepareIntl('1', ['ko'], ['Locale']);
      var got; try { Intl.Locale.throwRange(); } catch (e) { got = e; }
      if (!(got instanceof RangeError) || got.message !== 'bad locale') throw new Error('CASE ' + got);
    "#, 100).unwrap();
}

#[test]
fn a_library_built_from_another_jsi_is_refused() {
    let (other, missing) = std::thread::scope(|s| {
        let missing = s.spawn(|| stand_in("intl_no_jsi_version", &["-DSTAND_IN_JSI=nullptr"]));
        (stand_in("intl_other_jsi", &["-DSTAND_IN_JSI=\"0123456789ab\""]), missing.join().unwrap())
    });
    for (library, built) in [(other, "0123456789ab"), (missing, "an unknown version")] {
        // Twice: the refusal stays, and the getter stays in place for it.
        run(&library, &format!(r#"
          __bnPrepareIntl('1', ['ko'], ['Locale']);
          for (var i = 0; i < 2; i++) {{
            var got = 'loaded'; try {{ Intl.Locale; }} catch (e) {{ got = String(e); }}
            if (got.indexOf('{built}') < 0 || got.indexOf('{HOST_JSI}') < 0 || got.indexOf('Use the same BakeNative version') < 0) throw new Error('CASE ' + got);
          }}
        "#)).unwrap();
    }
}
