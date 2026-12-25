---
"@bake-native/core": patch
"@bake-native/screens": patch
---

On Android, Back now goes to the innermost active `ScreenStack` that can go back. With a stack in a page of another one, such as a sheet with screens of its own, Back left the app while the outer stack still had a page. The back button of the header follows the same rule. In development, two active stacks beside each other now log an error.
