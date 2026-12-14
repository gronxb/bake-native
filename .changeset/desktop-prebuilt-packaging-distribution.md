---
"bake-native": minor
"create-bake-app": minor
---

Enable first-class prebuilt desktop execution and packaging on macOS and Windows without requiring `--bakenative`, local Rust, or Hermes source builds for standard apps, and complete the desktop distribution pipeline with macOS Developer ID code signing, Hardened Runtime entitlements, and notarization (`xcrun notarytool` + `stapler`), Windows Authenticode signing (`signtool` / custom `signCommand`) and MSIX packaging (`makeappx`), desktop `BakeNativePackage.json` OTA compatibility checks (`bake release check --against`), and versioned desktop update feed manifests (`latest-mac.json` / `latest-windows.json`).
