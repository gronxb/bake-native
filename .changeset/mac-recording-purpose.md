---
"bake-native": patch
---

macOS packages now include a shared microphone usage description in Info.plist and enable audio input with default hardened signing. Set microphoneUsageDescription on the mac target to override the message or use false to opt out. Custom entitlements remain under the app's control.
