---
"@bake-native/react": patch
"@bake-native/octane": patch
---

Use the shared pointer- and keyboard-driven `CssSlider` for `Slider` on macOS (both inside and outside `Host` and in the `ui/swift-ui` macOS fallback), removing GPUI's non-interactive custom-painted slider path so mouse clicks and drags update slider values reliably on macOS and Windows.
