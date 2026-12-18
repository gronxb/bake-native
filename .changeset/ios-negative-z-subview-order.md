---
"@bake-native/core": patch
---

Order negative `z-index` content subviews before non-negative content subviews in UIKit while keeping `BakeDecorationView`s at the back and reverting the `BakeView.accessibilityElements` z-order override that regressed decorated containers.
