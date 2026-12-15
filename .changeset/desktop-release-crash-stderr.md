---
"@bake-native/core": patch
"@bake-native/toolchain-darwin-arm64": patch
"@bake-native/toolchain-win32-x64": patch
---

Print JS errors and console output from release macOS and Windows apps. The desktop host kept every `console.*` line and uncaught error in memory, so a release app printed nothing and its crash stack could not reach `bake symbolicate`. It now writes them to stderr, and on macOS also writes errors to the unified log (`log stream --process <App>`), which catches apps started from Finder or `bake run mac --release`. A release core also logs unhandled promise rejections as `Uncaught (in promise) <stack>` on every platform, where before they were dropped.
