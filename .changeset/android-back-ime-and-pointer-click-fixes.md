---
"@bake-native/core": patch
---

Fix Android pointer-child click bubbling and soft keyboard Back-press ordering:

- When tapping a child that only listens to pointer events (`onPointerDown`/`onPointerUp` without `onClick`) on Android, deliver the child's pointer events and still invoke the nearest enabled, visible clickable BakeNative ancestor's `onClick`.
- Dismiss a visible Android soft keyboard (IME) before closing an active `CloseWatcher` on Back press (system Back, gesture Back, and modal or sheet dialog Back), reconciling IME state cleanly after modal dismissal.
