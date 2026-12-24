---
"@bake-native/react": minor
---

**Breaking change.** React's `Text` has the CSS initial size and white space, as Octane and plain JavaScript already did. A `Text` without a size is 16 px, not 14 px, and it now takes the size and white space of its parent. A line break in a string shows as a space, and several spaces show as one.

Add `white-space: pre-wrap` to text that must keep its line breaks, such as chat messages, logs and code.

To keep the old look in a whole app, add one rule. Use `body`, never `:root`: a smaller size on `:root` makes every `rem` in the app smaller.

```css
body { font-size: 0.875rem; white-space: pre-wrap; }
```

Two things still differ from before: the rule also reaches elements other than `Text`, and a size or white space set on a parent now wins over it.

On macOS and Windows, the `enriched-markdown` module relied on the old white space. An app that has it loses the line breaks in paragraphs, quotes and code blocks until you run `npx bake module upgrade enriched-markdown`.
