---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"@bake-native/compiler": patch
"bake-native": patch
---

`Slider` takes `aria-hidden`, from the root of the package and from `/ui`, on all five platforms. Screen readers then skip the slider. Before, the prop was a build error, and a spread that held it was ignored without a word. A `Slider` inside a `Host` on iOS needs an app built with this version: an update for an older app leaves it visible to VoiceOver.
