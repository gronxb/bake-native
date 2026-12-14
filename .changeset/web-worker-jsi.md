---
"@bake-native/core": minor
"bake-native": minor
---

Add Web Standard Dedicated `Worker` (`new Worker(new URL('./...', import.meta.url), { type: 'module' })`) support on iOS, Android, macOS, and Windows via slim off-thread Hermes runtimes over JSI with structured cloning, `ArrayBuffer` transfers, worker-local timers/crypto/URL APIs, and `worker.terminate()` interruption.
