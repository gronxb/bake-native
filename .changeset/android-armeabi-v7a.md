---
"@bake-native/codegen": minor
"bake-native": minor
---

Build Android apps for 32-bit ARM phones: the CLI, the generated Gradle module and the runtime AAR accept `armeabi-v7a` next to `arm64-v8a` and `x86_64`. The default ABIs of `bake build` do not change; choose them with `BAKE_ANDROID_ABIS`. A host that compiles the generated Android module for an app that needs the FormatJS `Intl` library stops with a clear message for an ABI its FormatJS SDK has no library for.
