//! End-to-end integration tests compiling real dynamic plugin libraries (`bake_desktop_plugin_v1`),
//! loading them via `bake_host_gpui::load_plugin_modules`, and invoking sync, async, constant,
//! error, void, bytes, and event members from Hermes JS inside `BakeDesktopHost`.

#[cfg(target_os = "macos")]
#[test]
fn loads_real_compiled_swift_plugin_dylib_and_runs_in_hermes() {
    use bake_host_gpui::{BakeDesktopHost, load_plugin_modules};
    use std::process::Command;
    use std::time::{Duration, Instant};

    let tmp = std::env::temp_dir().join(format!(
        "bn-swift-plugin-e2e-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&tmp).unwrap();

    let swift_src = tmp.join("TestPlugin.swift");
    let dylib_path = tmp.join("libBakeAppModules.dylib");

    // Self-contained Swift plugin exporting the exact 6 bake_desktop_plugin_v1 C ABI symbols.
    let source = r##"
import Foundation

private let manifest = #"[{"name":"SwiftEcho","members":[{"name":"version","kind":"constant"},{"name":"shout","kind":"function"},{"name":"failSync","kind":"function"},{"name":"delayedUpper","kind":"asyncFunction"},{"name":"onPulse","kind":"event"}]}]"#

private func allocBytes(_ data: Data, outLen: UnsafeMutablePointer<Int>) -> UnsafePointer<UInt8>? {
  outLen.pointee = data.count
  let buf = UnsafeMutablePointer<UInt8>.allocate(capacity: max(data.count, 1))
  if data.count > 0 { data.copyBytes(to: buf, count: data.count) }
  return UnsafePointer(buf)
}

private func encodeJSON(_ value: Any) -> Data {
  (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])) ?? Data("null".utf8)
}

public typealias Deliver = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<UInt8>?, Int, Bool) -> Void
public typealias Release = @convention(c) (UnsafeMutableRawPointer?) -> Void

private final class CallbackBox: @unchecked Sendable {
  let ctx: UnsafeMutableRawPointer
  let deliver: Deliver
  let release: Release
  init(_ ctx: UnsafeMutableRawPointer, _ deliver: @escaping Deliver, _ release: @escaping Release) {
    self.ctx = ctx; self.deliver = deliver; self.release = release
  }
  deinit { release(ctx) }
  func send(_ data: Data, failed: Bool) {
    data.withUnsafeBytes { raw in
      deliver(ctx, raw.bindMemory(to: UInt8.self).baseAddress, data.count, failed)
    }
  }
}

private final class Instance {
  var activeSub: CallbackBox?
}

// No additional entry in the module manifest. Only hosts that can paint
// the surface make its name visible to the bundle.
@_cdecl("bake_surface_SwiftEcho_v1_name")
public func surfaceName() -> UnsafePointer<CChar> {
  let name: StaticString = "EchoImage"
  return UnsafeRawPointer(name.utf8Start).assumingMemoryBound(to: CChar.self)
}
@_cdecl("bake_surface_SwiftEcho_v1_open")
public func surfaceOpen(_ bytes: UnsafePointer<UInt8>?, _ count: Int) -> UnsafeMutableRawPointer? { nil }
public typealias EmitFrame = @convention(c) (
  UnsafeMutableRawPointer?, UInt64, UInt32, UInt32, UnsafePointer<UInt8>, Int
) -> Void
@_cdecl("bake_surface_SwiftEcho_v1_read")
public func surfaceRead(_ handle: UnsafeMutableRawPointer?, _ last: UInt64,
                        _ context: UnsafeMutableRawPointer?, _ emit: EmitFrame?) -> UInt32 { 0 }
@_cdecl("bake_surface_SwiftEcho_v1_close")
public func surfaceClose(_ handle: UnsafeMutableRawPointer?) {}

@_cdecl("bake_desktop_plugin_abi_version")
public func abiVersion() -> UInt32 { 1 }

@_cdecl("bake_desktop_plugin_manifest")
public func pluginManifest(_ outLen: UnsafeMutablePointer<Int>) -> UnsafePointer<UInt8>? {
  allocBytes(Data(manifest.utf8), outLen: outLen)
}

@_cdecl("bake_desktop_plugin_create")
public func pluginCreate(_ index: Int) -> UnsafeMutableRawPointer? {
  guard index == 0 else { return nil }
  return Unmanaged.passRetained(Instance()).toOpaque()
}

@_cdecl("bake_desktop_plugin_release")
public func pluginRelease(_ ptr: UnsafeMutableRawPointer?) {
  guard let ptr else { return }
  Unmanaged<Instance>.fromOpaque(ptr).release()
}

@_cdecl("bake_desktop_plugin_call")
public func pluginCall(
  _ ptr: UnsafeMutableRawPointer?,
  _ member: Int,
  _ argsPtr: UnsafePointer<UInt8>?,
  _ argsLen: Int,
  _ cbCtx: UnsafeMutableRawPointer?,
  _ deliver: @escaping Deliver,
  _ release: @escaping Release,
  _ outLen: UnsafeMutablePointer<Int>,
  _ outFailed: UnsafeMutablePointer<Bool>
) -> UnsafePointer<UInt8>? {
  outLen.pointee = 0
  outFailed.pointee = false
  let inst = Unmanaged<Instance>.fromOpaque(ptr!).takeUnretainedValue()
  let args: [Any]
  if let argsPtr, argsLen > 0,
     let parsed = try? JSONSerialization.jsonObject(with: Data(bytes: argsPtr, count: argsLen)) as? [Any] {
    args = parsed
  } else {
    args = []
  }
  let cb = cbCtx.map { CallbackBox($0, deliver, release) }

  switch member {
  case 0: // constant version
    return allocBytes(encodeJSON("0.9.0-plugin"), outLen: outLen)
  case 1: // sync shout(text)
    let text = (args.first as? String) ?? ""
    return allocBytes(encodeJSON(text.uppercased() + "!"), outLen: outLen)
  case 2: // sync failSync()
    outFailed.pointee = true
    return allocBytes(Data("E_CUSTOM: boom".utf8), outLen: outLen)
  case 3: // async delayedUpper(text)
    let text = (args.first as? String) ?? ""
    if let cb {
      DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(10)) {
        if text.isEmpty {
          cb.send(Data("E_EMPTY: empty input".utf8), failed: true)
        } else {
          cb.send(encodeJSON("ASYNC:" + text.uppercased()), failed: false)
        }
      }
    }
    return nil
  case 4: // event onPulse(start)
    inst.activeSub = cb
    if let cb {
      cb.send(encodeJSON(["seq": 7]), failed: false)
    }
    return allocBytes(Data("null".utf8), outLen: outLen)
  default:
    outFailed.pointee = true
    return allocBytes(Data("E_NATIVE: unknown member".utf8), outLen: outLen)
  }
}

@_cdecl("bake_desktop_plugin_free_str")
public func pluginFreeStr(_ ptr: UnsafePointer<UInt8>?, _ len: Int) {
  guard let ptr else { return }
  UnsafeMutablePointer(mutating: ptr).deallocate()
}
"##;
    std::fs::write(&swift_src, source).unwrap();

    let status = Command::new("xcrun")
        .args([
            "swiftc",
            "-emit-library",
            "-O",
            "-o",
            dylib_path.to_str().unwrap(),
            swift_src.to_str().unwrap(),
        ])
        .status()
        .expect("xcrun swiftc");
    assert!(status.success(), "swiftc failed to build test plugin dylib");

    let modules = load_plugin_modules(&dylib_path).expect("load_plugin_modules");
    assert_eq!(modules.len(), 1);

    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    for module in modules {
        host.register_module(module).unwrap();
    }

    let js = br#"
        if ('native' in globalThis) throw Error('global native must not exist');
        if (globalThis.__bnModuleConstants.SwiftEcho.surfaceView_EchoImage !== true) throw Error('surface probe missing');
        if (globalThis.__bnModuleConstants.SwiftEcho.surfaceViewName !== 'EchoImage') throw Error('surface missing');
        if (globalThis.__bnModuleConstants.SwiftEcho.version !== '0.9.0-plugin') throw Error('bad constant: ' + globalThis.__bnModuleConstants.SwiftEcho.version);
        if (__bn.invokeModule('SwiftEcho', 'shout', ['bake']) !== 'BAKE!') throw Error('bad sync');
        let caught = null;
        try { __bn.invokeModule('SwiftEcho', 'failSync', []); } catch (e) { caught = e; }
        if (!caught || caught.code !== 'E_CUSTOM') throw Error('bad sync error: ' + (caught && caught.code));
        globalThis.__bnHostEvent = (name, ev) => console.log(name + ':' + ev.seq);
        __bn.invokeModule('SwiftEcho', 'onPulse', [true]);
        __bn.invokeModule('SwiftEcho', 'delayedUpper', ['hello']).then(v => {
            console.log('ok:' + v);
            __bn.invokeModule('SwiftEcho', 'onPulse', [false]);
        });
        __bn.invokeModule('SwiftEcho', 'delayedUpper', ['']).catch(e => console.log('err:' + e.code));
    "#;
    host.boot_hermes_and_eval(js, "plugin_e2e.js").unwrap();

    let expected = ["SwiftEcho.onPulse:7", "ok:ASYNC:HELLO", "err:E_EMPTY"];
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        host.drain_host_commands();
        let logs: Vec<&str> = host.logs().iter().map(|(_, s)| s.as_str()).collect();
        if expected.iter().all(|want| logs.contains(want)) {
            let _ = std::fs::remove_dir_all(&tmp);
            return;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let logs: Vec<String> = host.logs().iter().map(|(_, s)| s.clone()).collect();
    let _ = std::fs::remove_dir_all(&tmp);
    panic!("expected plugin logs {expected:?}, got {logs:?}");
}

#[cfg(target_os = "macos")]
#[test]
fn loads_real_codegen_generated_swift_crypto_plugin_and_runs_in_hermes() {
    use bake_host_gpui::{BakeDesktopHost, load_plugin_modules};
    use std::path::PathBuf;
    use std::process::Command;

    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf();
    let codegen_dist = repo_root.join("packages/codegen/dist/index.js");
    if !codegen_dist.is_file() {
        return;
    }

    let tmp = std::env::temp_dir().join(format!(
        "bn-codegen-swift-crypto-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let src_dir = tmp.join("src");
    std::fs::create_dir_all(&src_dir).unwrap();
    let dylib_path = tmp.join("libBakeAppModules.dylib");

    // Generate real Swift plugin files using @bake-native/codegen's desktopPluginFiles('mac', ...)
    // against the unmodified registry/modules/crypto/Crypto.swift + Crypto.native.ts.
    let gen_script = format!(
        r#"
import {{ readFileSync, writeFileSync }} from 'node:fs';
import {{ join }} from 'node:path';
import {{ desktopPluginFiles, parseModuleSpec }} from {codegen};
const repo = {repo};
const out = {out};
const specTs = readFileSync(join(repo, 'registry/modules/crypto/Crypto.native.ts'), 'utf8');
const swiftText = readFileSync(join(repo, 'registry/modules/crypto/Crypto.swift'), 'utf8');
const spec = parseModuleSpec(specTs, 'native/crypto/Crypto.native.ts');
const files = desktopPluginFiles('mac', [{{
  name: 'crypto',
  module: 'Crypto',
  rust: 'crypto',
  locked: true,
  files: [{{ path: 'Crypto.swift', text: swiftText }}],
  deps: null,
}}], new Map([[spec.name, spec]]));
for (const f of files) writeFileSync(join(out, f.path), f.text, 'utf8');
"#,
        codegen = serde_json::to_string(codegen_dist.to_str().unwrap()).unwrap(),
        repo = serde_json::to_string(repo_root.to_str().unwrap()).unwrap(),
        out = serde_json::to_string(src_dir.to_str().unwrap()).unwrap(),
    );
    let node_status = Command::new("node")
        .args(["--input-type=module", "-e", &gen_script])
        .status();
    let Ok(node_status) = node_status else {
        let _ = std::fs::remove_dir_all(&tmp);
        return;
    };
    assert!(node_status.success(), "node codegen generation failed");

    let mut swift_files: Vec<String> = std::fs::read_dir(&src_dir)
        .unwrap()
        .filter_map(|e| {
            let p = e.ok()?.path();
            (p.extension().and_then(|s| s.to_str()) == Some("swift"))
                .then(|| p.to_string_lossy().into_owned())
        })
        .collect();
    swift_files.sort();

    let mut swiftc_args = vec![
        "swiftc".to_owned(),
        "-module-name".to_owned(),
        "BakeAppModules".to_owned(),
        "-emit-library".to_owned(),
        "-O".to_owned(),
        "-whole-module-optimization".to_owned(),
        "-DBAKE_GPUI".to_owned(),
        "-o".to_owned(),
        dylib_path.to_string_lossy().into_owned(),
    ];
    swiftc_args.extend(swift_files);

    let swiftc_status = Command::new("xcrun")
        .args(&swiftc_args)
        .status()
        .expect("xcrun swiftc");
    assert!(
        swiftc_status.success(),
        "swiftc failed to compile generated Crypto plugin"
    );

    // Load the REAL generated Swift plugin on a Rust worker thread (proving no MainActor deadlock!).
    let modules = load_plugin_modules(&dylib_path).expect("load generated Crypto plugin");
    assert_eq!(modules.len(), 1);

    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    for module in modules {
        host.register_module(module).unwrap();
    }
    let js = br#"
        __bn.invokeModule('Crypto', 'digestString', ['SHA-256', 'hello']).then(hash => {
            console.log('sha256:' + hash);
        }).catch(e => console.log('sha256_err:' + e));
        __bn.invokeModule('Crypto', 'randomBytes', [16, 'hex']).then(hex => {
            console.log('rand_len:' + (typeof hex === 'string' ? hex.length : -1));
        }).catch(e => console.log('rand_err:' + e));
    "#;
    host.boot_hermes_and_eval(js, "crypto_plugin_e2e.js")
        .unwrap();

    let expected = [
        "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
        "rand_len:32",
    ];
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    while std::time::Instant::now() < deadline {
        host.drain_host_commands();
        let logs: Vec<&str> = host.logs().iter().map(|(_, s)| s.as_str()).collect();
        if expected.iter().all(|want| logs.contains(want)) {
            let _ = std::fs::remove_dir_all(&tmp);
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    let logs: Vec<String> = host.logs().iter().map(|(_, s)| s.clone()).collect();
    let _ = std::fs::remove_dir_all(&tmp);
    panic!("expected Crypto plugin logs {expected:?}, got {logs:?}");
}
