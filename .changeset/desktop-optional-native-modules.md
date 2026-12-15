---
"bake-native": patch
---

Package router apps for macOS and Windows with the prebuilt desktop host. An optional native module, such as the router's `BakeNativeScreen`, now needs a custom GPUI host build only when its `native/` folder has code for that desktop target (Swift on macOS, Rust on Windows). Before, any optional module the prebuilt host lacked made `bake run mac`/`windows` ask for `--bakenative <checkout>`.
