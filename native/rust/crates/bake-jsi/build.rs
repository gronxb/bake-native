use std::{env, path::PathBuf, process::Command};

/// The API level without cargo-ndk (packages/codegen/src/link/android-abis.ts ANDROID_NATIVE_API).
const ANDROID_API: u32 = 28;

fn find_hermes_artifacts(native_dir: &std::path::Path) -> PathBuf {
    for var in ["BAKE_HERMES_ARTIFACTS", "HERMES_ARTIFACTS"] {
        if let Some(p) = env::var_os(var) {
            let pb = PathBuf::from(p);
            if pb.exists() {
                return pb;
            }
        }
    }
    let local = native_dir.join("hermes/artifacts");
    if local.exists() {
        return local;
    }
    panic!(
        "Hermes artifacts not found. Run `pnpm hermes` or set BAKE_HERMES_ARTIFACTS (checked {})",
        local.display()
    );
}

/// The files of `packages/cli/vendor/jsi` the Android host's own Hermes headers must equal: the app's Intl
/// library is compiled from that copy, and its objects cross into this host.
const JSI_COPY: &[&str] = &["decorator.h", "hermes-interfaces.h", "instrumentation.h", "jsi-inl.h", "jsi.h"];

fn check_jsi_copy(include: &std::path::Path, copy: &std::path::Path) {
    let read = |file: PathBuf| {
        println!("cargo:rerun-if-changed={}", file.display());
        let text = std::fs::read_to_string(&file).unwrap_or_else(|e| panic!("cannot read {}: {e}", file.display()));
        text.replace("\r\n", "\n")
    };
    for name in JSI_COPY {
        let (own, pinned) = (include.join("jsi").join(name), copy.join("jsi").join(name));
        assert!(
            read(own.clone()) == read(pinned.clone()),
            "{} differs from {}. Build the pinned Hermes again (`pnpm hermes`), or update the copy after a new pin \
             (`node tools/vendor-jsi.ts`)",
            own.display(),
            pinned.display()
        );
    }
}

fn strip_win_verbatim(p: PathBuf) -> PathBuf {
    let s = p.display().to_string();
    PathBuf::from(s.trim_start_matches(r"\\?\"))
}

// The CLI supplies this directory only for the app's GPUI Cargo invocation.
// SwiftPM and Android link the adapters in their own host build systems.
struct DesktopIntl {
    sdk: PathBuf,
    sources: Vec<PathBuf>,
    lib: PathBuf,
}

impl DesktopIntl {
    fn load(target: &str) -> Option<Self> {
        println!("cargo:rerun-if-env-changed=BAKE_APP_INTL_DIR");
        let dir = PathBuf::from(env::var_os("BAKE_APP_INTL_DIR")?);
        let filename = match target {
            "aarch64-apple-darwin" => "libformatjs_intl_hermes.a",
            "x86_64-pc-windows-msvc" => "formatjs_intl_hermes.lib",
            _ => panic!("no FormatJS desktop SDK for {target}"),
        };
        let list = dir.join("sources.txt");
        let text = std::fs::read_to_string(&list)
            .unwrap_or_else(|e| panic!("cannot read {}: {e}. Run bake native link again", list.display()));
        let mut lines = text.lines();
        let sdk = PathBuf::from(lines.next().expect("missing FormatJS SDK path"));
        assert!(sdk.is_absolute(), "expected absolute FormatJS SDK path");
        let lib = sdk.join("lib").join(target);
        let archive = lib.join(filename);
        assert!(archive.is_file(), "missing FormatJS library {}", archive.display());
        let mut sources = vec![dir.join("install.cpp")];
        for file in lines {
            let stem = file.strip_suffix(".cpp").expect("expected FormatJS C++ adapter");
            assert!(
                !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'),
                "invalid FormatJS adapter {file}"
            );
            sources.push(sdk.join("src").join(file));
        }
        assert!(sources.len() > 1, "no FormatJS adapters in {}", list.display());
        for input in [list, sources[0].clone(), sdk.join("include"), sdk.join("src"), archive] {
            println!("cargo:rerun-if-changed={}", input.display());
        }
        Some(Self { sdk, sources, lib })
    }

    fn link(&self) {
        // Link the SDK archive only at the final app link. The release job
        // namespaces its Rust internals so the GPUI executable can use its own std.
        println!("cargo:rustc-link-search=native={}", self.lib.display());
        println!("cargo:rustc-link-lib=static:-bundle=formatjs_intl_hermes");
    }
}

const JSI_HEADERS: &[&str] = &[
    "bake_clone.h",
    "bake_clone_codec.h",
    "bake_clone_internal.h",
    "bake_console_format.h",
    "bake_intl.h",
    "bake_intl_accept.h",
    "bake_jsi.h",
    "bake_jsi_c.h",
    "bake_jsi_core.h",
    "bake_jsi_doc.h",
    "bake_jsi_gate.h",
    "bake_jsi_internal.h",
    "bake_url_bootstrap.h",
    "bake_worker.h",
    "bake_worker_core.h",
    "bake_worker_internal.h",
];

const JSI_CPP_SOURCES: &[&str] = &[
    "bake_clone.cpp",
    "bake_clone_codec.cpp",
    "bake_clone_deserialize.cpp",
    "bake_clone_serialize.cpp",
    "bake_clone_transfer.cpp",
    "bake_jsi.cpp",
    "bake_jsi_bootstrap.cpp",
    "bake_jsi_bridge.cpp",
    "bake_jsi_c.cpp",
    "bake_jsi_core.cpp",
    "bake_jsi_dom.cpp",
    "bake_jsi_value.cpp",
    "bake_jsi_web.cpp",
    "bake_worker.cpp",
    "bake_worker_apis.cpp",
    "bake_worker_core.cpp",
    "bake_worker_instance.cpp",
];

fn main() {
    println!("cargo:rerun-if-env-changed=BAKE_HERMES_ARTIFACTS");
    println!("cargo:rerun-if-env-changed=HERMES_ARTIFACTS");

    let manifest_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let native_dir = strip_win_verbatim(manifest_dir.join("../../..").canonicalize().unwrap());
    let jsi_dir = native_dir.join("jsi");
    let bake_core_inc = strip_win_verbatim(manifest_dir.join("../bake-core/include").canonicalize().unwrap());

    for f in JSI_HEADERS.iter().chain(JSI_CPP_SOURCES.iter()) {
        println!("cargo:rerun-if-changed={}", jsi_dir.join(f).display());
    }
    println!("cargo:rerun-if-changed={}", bake_core_inc.join("bake_core.h").display());

    // As `cfg(debug_assertions)` of the Rust side: `bake_jsi_core_check_entry` is not in a release build.
    let checks = env::var("PROFILE").is_ok_and(|profile| profile != "release");

    let artifacts = find_hermes_artifacts(&native_dir);
    let target = env::var("TARGET").unwrap();
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    let arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let intl = if os == "windows" || os == "macos" {
        DesktopIntl::load(&target)
    } else {
        None
    };
    let mut sources: Vec<PathBuf> = JSI_CPP_SOURCES.iter().map(|f| jsi_dir.join(f)).collect();
    if let Some(plan) = &intl {
        sources.extend_from_slice(&plan.sources);
    } else if os == "macos" {
        // Plain tools and tests have the same optional weak installer as the Apple host.
        println!("cargo:rustc-link-arg=-Wl,-U,_bake_app_install_intl");
    }

    if os == "windows" {
        let slice = match arch.as_str() {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            _ => panic!("unsupported Windows arch {arch}"),
        };
        let candidate = artifacts.join("windows").join(slice);
        let dir = if candidate.exists() {
            candidate
        } else if artifacts.join("include").exists() {
            artifacts.clone()
        } else if artifacts.parent().is_some_and(|p| p.join("include").exists()) {
            artifacts.parent().unwrap().to_path_buf()
        } else {
            candidate
        };
        let dir_str = dir.display().to_string();
        let dir_clean = PathBuf::from(dir_str.trim_start_matches(r"\\?\"));
        let jsi_clean = PathBuf::from(jsi_dir.display().to_string().trim_start_matches(r"\\?\"));
        let inc_clean = PathBuf::from(bake_core_inc.display().to_string().trim_start_matches(r"\\?\"));

        let mut objs = Vec::new();
        for src in sources {
            let obj_path = out.join(src.file_name().unwrap()).with_extension("obj");
            let mut cmd = Command::new("cl");
            if checks {
                cmd.arg("/DBAKE_JSI_CHECKS");
            }
            if let Some(plan) = &intl {
                cmd.args(["/DBAKE_APP_INTL", "/bigobj", "/Gy"])
                    .arg(format!("/I{}", plan.sdk.join("include").display()))
                    .arg(format!("/I{}", plan.sdk.join("src").display()));
            }
            let status = cmd
                .args(["/nologo", "/c", "/std:c++17", "/O2", "/MD", "/EHsc", "/utf-8", "/W3"])
                .args(["/DNOMINMAX", "/DWIN32_LEAN_AND_MEAN"])
                .arg(format!("/I{}", dir_clean.join("include").display()))
                .arg(format!("/I{}", jsi_clean.display()))
                .arg(format!("/I{}", inc_clean.display()))
                .arg(&src)
                .arg(format!("/Fo{}", obj_path.display()))
                .status()
                .expect("cl not found: activate MSVC environment");
            assert!(status.success(), "failed to compile {}", src.display());
            objs.push(obj_path);
        }
        let lib_out = out.join("bake_jsi_cpp.lib");
        let status = Command::new("lib")
            .arg("/nologo")
            .arg(format!("/OUT:{}", lib_out.display()))
            .args(&objs)
            .status()
            .expect("lib not found");
        assert!(status.success(), "failed to archive bake_jsi_cpp.lib");

        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=bake_jsi_cpp");
        if let Some(plan) = intl {
            plan.link();
        }
        println!("cargo:rustc-link-search=native={}", dir_clean.display());
        println!("cargo:rustc-link-search=native={}", dir_clean.join("lib").display());
        println!("cargo:rustc-link-lib=dylib=hermesvm");
        println!("cargo:rustc-link-lib=static=jsi");
        println!("cargo:rustc-link-lib=bcrypt");
        copy_hermes_dll_beside_outputs(&dir_clean, &out);
        return;
    }

    if os == "android" {
        let abi = match arch.as_str() {
            "aarch64" => "arm64-v8a",
            "x86_64" => "x86_64",
            "arm" => "armeabi-v7a",
            "x86" => "x86",
            _ => panic!("unsupported Android arch {arch}"),
        };
        let triple = match arch.as_str() {
            "aarch64" => "aarch64-linux-android",
            "x86_64" => "x86_64-linux-android",
            "arm" => "armv7a-linux-androideabi",
            "x86" => "i686-linux-android",
            _ => unreachable!(),
        };
        let android_dir = artifacts.join("android");
        let abi_dir = android_dir.join(abi);
        let candidate_incs = [
            android_dir.join("include"),
            artifacts.join("include"),
            artifacts.join("windows/x64/include"),
        ];

        // Prefer CXX/AR set by cargo-ndk, otherwise resolve directly from ANDROID_NDK_ROOT.
        let cxx = env::var(format!("CXX_{}", target.replace('-', "_")))
            .or_else(|_| env::var("CXX"))
            .unwrap_or_else(|_| {
                let ndk = env::var("ANDROID_NDK_ROOT")
                    .or_else(|_| env::var("ANDROID_NDK_HOME"))
                    .expect("set ANDROID_NDK_ROOT or build via cargo-ndk");
                let prebuilt = PathBuf::from(ndk).join("toolchains/llvm/prebuilt");
                let host_dir = std::fs::read_dir(&prebuilt)
                    .expect("NDK prebuilt dir missing")
                    .filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .find(|p| p.is_dir())
                    .expect("NDK host toolchain dir missing");
                let ext = if cfg!(windows) { ".cmd" } else { "" };
                host_dir
                    .join("bin")
                    .join(format!("{triple}{ANDROID_API}-clang++{ext}"))
                    .to_string_lossy()
                    .into_owned()
            });
        let ar = env::var(format!("AR_{}", target.replace('-', "_")))
            .or_else(|_| env::var("AR"))
            .unwrap_or_else(|_| {
                let ndk = env::var("ANDROID_NDK_ROOT")
                    .or_else(|_| env::var("ANDROID_NDK_HOME"))
                    .expect("set ANDROID_NDK_ROOT or build via cargo-ndk");
                let prebuilt = PathBuf::from(ndk).join("toolchains/llvm/prebuilt");
                let host_dir = std::fs::read_dir(&prebuilt)
                    .expect("NDK prebuilt dir missing")
                    .filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .find(|p| p.is_dir())
                    .expect("NDK host toolchain dir missing");
                let ext = if cfg!(windows) { ".exe" } else { "" };
                host_dir
                    .join("bin")
                    .join(format!("llvm-ar{ext}"))
                    .to_string_lossy()
                    .into_owned()
            });

        let target_key = target.replace('-', "_");
        let cxxflags = env::var(format!("CXXFLAGS_{target_key}"))
            .or_else(|_| env::var("CXXFLAGS"))
            .unwrap_or_default();
        let mut extra_cxxflags: Vec<String> = cxxflags
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        if !extra_cxxflags
            .iter()
            .any(|f| f.starts_with("--target") || f == "-target")
            && !cxx.contains(triple)
        {
            extra_cxxflags.push(format!("--target={triple}{ANDROID_API}"));
        }

        let jsi_version = strip_win_verbatim(native_dir.join("../packages/cli/native/intl").canonicalize().unwrap());
        let jsi_copy = strip_win_verbatim(native_dir.join("../packages/cli/vendor/jsi").canonicalize().unwrap());
        println!("cargo:rerun-if-changed={}", jsi_version.join("bake_jsi_version.h").display());
        // The compiler takes jsi.h from the first of these that has it.
        let include = candidate_incs.iter().find(|dir| dir.join("jsi/jsi.h").exists());
        check_jsi_copy(include.expect("Hermes has no jsi/jsi.h for Android. Run `pnpm hermes`"), &jsi_copy);
        let mut objs = Vec::new();
        for src in JSI_CPP_SOURCES {
            let obj_path = out.join(src).with_extension("o");
            let mut cmd = Command::new(&cxx);
            if checks {
                cmd.arg("-DBAKE_JSI_CHECKS");
            }
            cmd.args(&extra_cxxflags);
            cmd.args(["-c", "-std=c++17", "-O2", "-fPIC", "-fexceptions", "-frtti"]);
            for inc in &candidate_incs {
                if inc.exists() {
                    cmd.arg("-I").arg(inc);
                }
            }
            let status = cmd
                .arg("-I")
                .arg(&jsi_dir)
                .arg("-I")
                .arg(&bake_core_inc)
                .arg("-I")
                .arg(&jsi_version)
                .arg(jsi_dir.join(src))
                .arg("-o")
                .arg(&obj_path)
                .status()
                .unwrap_or_else(|e| panic!("failed to invoke Android clang++ ({cxx}): {e}"));
            assert!(status.success(), "failed to compile {src} for Android {abi}");
            objs.push(obj_path);
        }

        let ar_out = out.join("libbake_jsi_cpp.a");
        if ar_out.exists() {
            std::fs::remove_file(&ar_out).expect("failed to replace Android JSI archive");
        }
        let status = Command::new(&ar)
            .arg("crs")
            .arg(&ar_out)
            .args(&objs)
            .status()
            .unwrap_or_else(|e| panic!("failed to invoke llvm-ar ({ar}): {e}"));
        assert!(status.success(), "failed to archive Android libbake_jsi_cpp.a");

        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=bake_jsi_cpp");
        println!("cargo:rustc-link-search=native={}", abi_dir.display());
        println!("cargo:rustc-link-lib=dylib=hermesvm");
        println!("cargo:rustc-link-lib=dylib=c++_shared");
        println!("cargo:rustc-link-lib=dylib=log");
        return;
    }

    // Apple targets (macOS, iOS, iOS Simulator)
    let (sdk, clang_target) = match target.as_str() {
        "aarch64-apple-darwin" => ("macosx", "arm64-apple-macos14"),
        "x86_64-apple-darwin" => ("macosx", "x86_64-apple-macos14"),
        "aarch64-apple-ios" => ("iphoneos", "arm64-apple-ios16"),
        "aarch64-apple-ios-sim" => ("iphonesimulator", "arm64-apple-ios16-simulator"),
        _ => panic!("unsupported Apple target {target}"),
    };

    let sdk_out = Command::new("xcrun")
        .args(["--sdk", sdk, "--show-sdk-path"])
        .output()
        .expect("xcrun failed");
    assert!(sdk_out.status.success(), "xcrun --sdk {sdk} failed");
    let sdk_path = String::from_utf8(sdk_out.stdout).unwrap();

    let mut objs = Vec::new();
    for src in sources {
        let obj_path = out.join(src.file_name().unwrap()).with_extension("o");
        let mut cmd = Command::new("xcrun");
        cmd.args(["--sdk", sdk, "clang++", "-c", "-std=c++17", "-O2", "-target", clang_target])
            .args(["-isysroot", sdk_path.trim()])
            .arg("-I")
            .arg(artifacts.join("include"))
            .arg("-I")
            .arg(&jsi_dir)
            .arg("-I")
            .arg(&bake_core_inc);
        if checks {
            cmd.arg("-DBAKE_JSI_CHECKS");
        }
        if let Some(plan) = &intl {
            cmd.arg("-DBAKE_APP_INTL")
                .arg("-I")
                .arg(plan.sdk.join("include"))
                .arg("-I")
                .arg(plan.sdk.join("src"));
        }
        let status = cmd
            .arg(&src)
            .arg("-o")
            .arg(&obj_path)
            .status()
            .expect("clang++ failed");
        assert!(status.success(), "failed to compile {}", src.display());
        objs.push(obj_path);
    }

    let ar_out = out.join("libbake_jsi_cpp.a");
    // ar replaces named members but keeps stale adapters when the app drops an API.
    if ar_out.exists() {
        std::fs::remove_file(&ar_out).expect("failed to replace JSI archive");
    }
    let status = Command::new("xcrun")
        .arg("ar")
        .arg("crs")
        .arg(&ar_out)
        .args(&objs)
        .status()
        .expect("ar failed");
    assert!(status.success(), "failed to archive libbake_jsi_cpp.a");

    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=bake_jsi_cpp");

    if let Some(plan) = intl {
        plan.link();
        println!("cargo:rustc-link-lib=resolv");
    }

    let static_dir = artifacts.join("static").join(sdk);
    let static_hermes = static_dir.join("libhermes.a");
    if static_hermes.exists() {
        println!("cargo:rustc-link-search=native={}", static_dir.display());
        println!("cargo:rustc-link-lib=static=hermes");
        println!("cargo:rustc-link-lib=framework=Foundation");
    } else {
        let slice = match target.as_str() {
            "aarch64-apple-darwin" | "x86_64-apple-darwin" => "macos-arm64",
            "aarch64-apple-ios" => "ios-arm64",
            "aarch64-apple-ios-sim" => "ios-arm64-simulator",
            _ => unreachable!(),
        };
        let fw = artifacts.join("hermesvm.xcframework").join(slice);
        println!("cargo:rustc-link-search=framework={}", fw.display());
        println!("cargo:rustc-link-lib=framework=hermesvm");
        println!("cargo:rustc-link-arg=-Wl,-rpath,{}", fw.display());
    }
    println!("cargo:rustc-link-lib=c++");
}

/// Windows loads hermesvm.dll from the executable's directory, so put it beside every program that
/// links bake-jsi: target/<profile> (bins such as bake_headless), its deps/ (test executables) and
/// this OUT_DIR (bake-jsi's own Hermes test harness). Without it they exit with
/// STATUS_DLL_NOT_FOUND unless the artifacts directory happens to be on PATH.
fn copy_hermes_dll_beside_outputs(hermes_dir: &std::path::Path, out: &std::path::Path) {
    let dll = ["hermesvm.dll", "bin/hermesvm.dll", "lib/hermesvm.dll"]
        .iter()
        .map(|rel| hermes_dir.join(rel))
        .find(|p| p.exists());
    let Some(dll) = dll else {
        println!("cargo:warning=hermesvm.dll not found under {}", hermes_dir.display());
        return;
    };
    println!("cargo:rerun-if-changed={}", dll.display());
    // OUT_DIR is target/<profile>/build/<crate>-<hash>/out (or build/<crate>/<hash>/out).
    let Some(profile_dir) = out.ancestors().find(|p| p.file_name().is_some_and(|n| n == "build")).and_then(|p| p.parent())
    else {
        return;
    };
    for dest_dir in [profile_dir.to_path_buf(), profile_dir.join("deps"), out.to_path_buf()] {
        let dest = dest_dir.join("hermesvm.dll");
        let same = std::fs::metadata(&dest)
            .ok()
            .zip(std::fs::metadata(&dll).ok())
            .is_some_and(|(d, s)| d.len() == s.len() && d.modified().ok() >= s.modified().ok());
        if same {
            continue;
        }
        if let Err(err) = std::fs::create_dir_all(&dest_dir).and_then(|_| std::fs::copy(&dll, &dest)) {
            println!("cargo:warning=could not copy hermesvm.dll to {}: {err}", dest.display());
        }
    }
}
