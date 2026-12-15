---
'@bake-native/core': patch
---

Paint `<BakeView>` HTML inside SwiftUI hosts (such as `ContextMenu.Trigger` and `ContextMenu.Preview`) on a cold launch from a baked first frame. Hermes mounts new portal views in place of the baked ones while the Host payload stays the same, and the nested SwiftUI slot now picks them up instead of staying blank until an HMR update.
