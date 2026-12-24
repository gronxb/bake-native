use std::{env, fs, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    if os == "macos" {
        // Cargo link arguments from bake-jsi do not propagate to the GPUI executables.
        println!("cargo:rerun-if-env-changed=BAKE_APP_INTL_DIR");
        if env::var_os("BAKE_APP_INTL_DIR").is_none() {
            println!("cargo:rustc-link-arg=-Wl,-U,_bake_app_install_intl");
        }
    }
    if os != "windows" {
        return;
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    let manifest = out.join("bake_host_gpui.manifest");
    let rc = out.join("bake_host_gpui.rc");
    let res = out.join("bake_host_gpui.res");
    fs::write(
        &manifest,
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0" xmlns:asmv3="urn:schemas-microsoft-com:asm.v3">
  <asmv3:application>
    <asmv3:windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
    </asmv3:windowsSettings>
  </asmv3:application>
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df"/>
    </dependentAssembly>
  </dependency>
</assembly>
"#,
    )
    .expect("write manifest");
    let manifest_slash = manifest.display().to_string().replace('\\', "/");
    fs::write(&rc, format!("#pragma code_page(65001)\n1 24 \"{manifest_slash}\"\n")).expect("write rc");
    let status = Command::new("rc")
        .args(["/nologo", "/fo"])
        .arg(&res)
        .arg(&rc)
        .status()
        .expect("rc.exe not found in Windows SDK PATH");
    assert!(status.success(), "rc.exe failed to compile bake_host_gpui.rc");
    // The tests too: one that opens a window needs the common controls of the manifest.
    for programs in ["bins", "tests"] {
        println!("cargo:rustc-link-arg-{programs}=/MANIFEST:NO");
        println!("cargo:rustc-link-arg-{programs}={}", res.display());
    }
}
