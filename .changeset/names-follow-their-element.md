---
'@bake-native/core': patch
---

A `<Text>` with one string in it and a `::before` or `::after` shows its text once on native targets. Until now `<Text className="after:content-['!']">word</Text>` showed "wordword!". A heading, a button or a label of this kind has the sign in its name for a screen reader too, as in a browser, and the name follows a sign that comes, goes or changes.

On iOS and Android, an element with `aria-labelledby` gets its new name when the element it names changes: another text, an `aria-label`, another `id`, or an element that comes or goes. An invalid field gets its new error from `aria-errormessage` in the same way on iOS. Until now a screen reader kept the first one. A field also gets a new name from its `<label for>` when a container query, or a focus that goes with its element, changes that label. A hidden element now gives its text to `aria-describedby` on macOS and Windows, and a hidden part of a visible element no longer counts in a name, as in a browser.
