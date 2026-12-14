---
"create-bake-app": patch
---

Hide the default empty `UINavigationBar` on the root `UINavigationController` in the iOS app template (`ios/App/App.swift`) so headerless templates (`blank`, `shadcn`) no longer receive a 44pt phantom top safe-area inset while `<Header>`-based screens (`router`) continue revealing the navigation bar automatically.
