---
"@bake-native/core": minor
---

Fix cross-platform UIKit/Android/Web E2E reliability and host bugs for 0.5.0:

- **iOS UIKit (`BakeView.hitTest`)**: resolve hits on non-interactive descendants (such as expanded `::after` hit-target boxes on checkboxes/radio items and decorative icons) back to the owning accessible leaf control so UIKit and AX hit-testing target the control itself while preserving interactive descendants.
- **Android Linking registry module (`linking@2.1.6`)**: launch Android app/notification Settings intents with `Intent.FLAG_ACTIVITY_NEW_TASK` so Settings opens in its own task instead of stacking over the app's Activity task.
- **Codex Relay (`examples/codex-relay`)**: only mount the permanent desktop sidebar when the viewport meets the expanded drawer breakpoint so narrow viewports do not duplicate drawer controls in the DOM.
- **E2E & headless desktop suite**: harden mobile assertion/action timeouts, Sonner/intl-format/registry-modules/stress-views/native-dialogs stability, DPR=2 `1/128px` Tooltip center tolerance in headless desktop tests, and Android `--no-test-ime` documentation.
