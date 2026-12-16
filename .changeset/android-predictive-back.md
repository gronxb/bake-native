---
"@bake-native/core": patch
---

Handle Android predictive back (`targetSdk = 36` / Android 16 default `OnBackInvokedDispatcher`) in `BakeNativeRootView` by dynamically registering a `PRIORITY_OVERLAY` callback (plus `OnBackPressedDispatcher` fallback) only while a JS `CloseWatcher`, auto popover, or open modal/overlay is active.
