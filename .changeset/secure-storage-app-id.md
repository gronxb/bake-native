---
'@bake-native/core': minor
---

**Breaking change.** On macOS and Windows, the module `secure-storage` 2.0.0 keeps the values of each app apart. All apps of a user share one keychain (macOS) or one Credential Manager (Windows), and every BakeNative app used the same service name in it. Two apps with the key `session` replaced each other's value, and could read it.

The default service was `bakenative.secure-storage`. Now it is `bakenative.secure-storage.<id>`, where `<id>` is the desktop app id. iOS and Android do not change, and neither do calls that pass `service`. On macOS, `format: 'expo-secure-store'` keeps its own service names.

**What you do:** run `bake module upgrade secure-storage`. Your app then no longer finds the values that it wrote before, so a user signs in again. To keep a value, read it with `getItem(key, { service: 'bakenative.secure-storage' })`, check it, and write it again without `service`. Do this only once and remember it, for example in `KvStorage`: `deleteItem` leaves the old value, so an app that reads it again finds an old session after a sign-out. Do not delete the old value, because another app may have written it or still use it.

A program without an app id must pass `service`; without it, the call fails with `E_FAILED`.
