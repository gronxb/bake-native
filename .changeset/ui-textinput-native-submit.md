---
'@bake-native/react': patch
'@bake-native/octane': patch
---

Universal UI `TextInput` runs `onSubmitEditing` on Android when the keyboard's return key or Enter is pressed while a word is still being composed. It now listens for the host's submit event on native hosts, as the renderer `TextInput` does.
