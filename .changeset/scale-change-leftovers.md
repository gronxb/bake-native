---
"@bake-native/core": patch
---

When the screen gets another scale, for example after the user changes the display size, nothing of the old scale stays. On iOS and Android the background and border of a `<Text>` inside a line now sit on whole pixels of the new scale. A `<ScrollView>` or a page that was scrolled to its end stays at its end, also when its content gets shorter later.
