---
'@bake-native/core': patch
---

A `<Text>` with one string in it and a `::before` or `::after` shows its text once on native targets. Until now `<Text className="after:content-['!']">word</Text>` showed "wordword!". A heading, a button or a label of this kind has the sign in its name for a screen reader too, as in a browser. The name also follows a sign that comes, goes or changes, so a heading that loses its `*` loses it for a reader too.
