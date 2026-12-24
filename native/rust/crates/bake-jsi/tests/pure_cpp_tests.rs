use std::path::PathBuf;
use std::process::Command;

/// Compiles and executes the pure C++17 unit tests for `bake_clone_codec`, `bake_jsi_core`,
/// and `bake_worker_core` WITHOUT any Hermes, JSI, or `bake_core` include directories or
/// libraries. Passing this test mechanically proves that the extracted pure C++ modules
/// have zero compile-time or link-time coupling to Hermes or JSI.
#[test]
fn pure_cpp_modules_compile_and_pass_without_hermes_or_jsi() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let jsi_dir = manifest_dir
        .join("../../../jsi")
        .canonicalize()
        .expect("native/jsi directory must exist");
    let tests_dir = jsi_dir.join("tests");

    let sources = [
        jsi_dir.join("bake_clone_codec.cpp"),
        jsi_dir.join("bake_jsi_core.cpp"),
        jsi_dir.join("bake_worker_core.cpp"),
        tests_dir.join("pure_test_main.cpp"),
        tests_dir.join("clone_codec_test.cpp"),
        tests_dir.join("jsi_core_test.cpp"),
        tests_dir.join("gate_test.cpp"),
        tests_dir.join("worker_core_test.cpp"),
    ];

    let work_dir = std::env::temp_dir().join(format!("bake-jsi-pure-tests-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&work_dir);
    std::fs::create_dir_all(&work_dir).expect("create temp dir for pure C++ tests");

    let exe_path = if cfg!(windows) {
        work_dir.join("pure_cpp_tests.exe")
    } else {
        work_dir.join("pure_cpp_tests")
    };

    let compile_output = if cfg!(windows) {
        let jsi_clean = jsi_dir.display().to_string();
        let jsi_clean = jsi_clean.trim_start_matches(r"\\?\");
        let tests_clean = tests_dir.display().to_string();
        let tests_clean = tests_clean.trim_start_matches(r"\\?\");
        let work_clean = work_dir.display().to_string();
        let work_clean = work_clean.trim_start_matches(r"\\?\");
        let exe_clean = exe_path.display().to_string();
        let exe_clean = exe_clean.trim_start_matches(r"\\?\");

        let mut cmd = Command::new("cl");
        cmd.current_dir(&work_dir)
            .args(["/nologo", "/std:c++17", "/EHsc", "/utf-8", "/W3"])
            .arg(format!("/I{jsi_clean}"))
            .arg(format!("/I{tests_clean}"))
            .arg(format!("/Fo{work_clean}\\"))
            .arg(format!("/Fe{exe_clean}"));
        for src in &sources {
            let s = src.display().to_string();
            cmd.arg(s.trim_start_matches(r"\\?\"));
        }
        cmd.output().expect("cl not found: activate MSVC environment")
    } else if cfg!(target_os = "macos") {
        let mut cmd = Command::new("xcrun");
        cmd.args(["clang++", "-std=c++17", "-Wall", "-Wextra", "-Werror", "-pthread"])
            .arg("-I")
            .arg(&jsi_dir)
            .arg("-I")
            .arg(&tests_dir);
        for src in &sources {
            cmd.arg(src);
        }
        cmd.arg("-o").arg(&exe_path);
        cmd.output().expect("xcrun clang++ failed to start")
    } else {
        let mut cmd = Command::new("c++");
        cmd.args(["-std=c++17", "-Wall", "-Wextra", "-Werror", "-pthread"])
            .arg("-I")
            .arg(&jsi_dir)
            .arg("-I")
            .arg(&tests_dir);
        for src in &sources {
            cmd.arg(src);
        }
        cmd.arg("-o").arg(&exe_path);
        cmd.output().expect("c++ failed to start")
    };

    if !compile_output.status.success() {
        let _ = std::fs::remove_dir_all(&work_dir);
        panic!(
            "Failed to compile pure C++ tests without Hermes/JSI:\nstdout:\n{}\nstderr:\n{}",
            String::from_utf8_lossy(&compile_output.stdout),
            String::from_utf8_lossy(&compile_output.stderr)
        );
    }

    let run_output = Command::new(&exe_path)
        .output()
        .expect("failed to execute pure_cpp_tests binary");
    let _ = std::fs::remove_dir_all(&work_dir);

    assert!(
        run_output.status.success(),
        "Pure C++ unit tests failed:\nstdout:\n{}\nstderr:\n{}",
        String::from_utf8_lossy(&run_output.stdout),
        String::from_utf8_lossy(&run_output.stderr)
    );
    let stdout = String::from_utf8_lossy(&run_output.stdout);
    assert!(
        stdout.contains("0 failed"),
        "Unexpected pure C++ test output:\n{stdout}"
    );
}
