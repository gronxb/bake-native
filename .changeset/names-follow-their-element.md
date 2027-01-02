---
'@bake-native/core': patch
---

A `<Text>` with one string in it and a `::before` or `::after` shows its text once on native targets. Until now `<Text className="after:content-['!']">word</Text>` showed "wordword!". A heading, a button or a label of this kind has the sign in its name for a screen reader too, as in a browser, and the name follows a sign that comes, goes or changes.

On iOS and Android, an element with `aria-labelledby` gets its new name when the element it names changes: another text, an `aria-label`, another `id`, or an element that comes or goes. An `aria-labelledby` that points at a field gives the name of that field: its `aria-label`, else its label, else its placeholder. Until now it gave only the `aria-label`. An invalid field gets its new error from `aria-errormessage` in the same way on iOS. Until now a screen reader kept the first one. A field named by a text with `for` gets its new name when that text, its `aria-label` or its `aria-hidden` changes, when it comes, goes or moves, and when a container query or a focus that goes with its element changes it. A hidden element now gives its text to `aria-describedby` on macOS and Windows, and a hidden part of a visible element no longer counts in a name, as in a browser. An element with `display: none` gives its letters as they are written, without `text-transform`.

On macOS and Windows, a screen reader says the error of a field once when `aria-describedby` and `aria-errormessage` name the same element, or when the error stands inside the description. Until now it said it twice. A label with a press handler takes presses of its own for a screen reader only while it has no field, also after the field comes, goes or changes its `id`, `type` or press handler. A field that moves out of the text around it that was its label no longer keeps the name.

A text that gets new words while it is hidden with `display: none` shows them when it comes back. Until now it showed the old words when a class of another element, a container query or `:focus-within` had hidden it, as in `.closed .title { display: none }`. A hidden text sends nothing to the host until it shows.

The styles that `:focus-within` gives go away after the field with the focus is removed, in the text and the size of an element too. Until now `.card:focus-within .title::after { content: '*' }` left its sign on the screen after the focused field was gone.
