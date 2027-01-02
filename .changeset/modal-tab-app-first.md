---
"@bake-native/core": patch
---

On the web, a key handler of the app now gets Tab before an open `Modal` moves the focus, as in a `<dialog>`. After `event.preventDefault()` the focus stays where it is or where the handler puts it. When the handler removes, hides, disables or blurs the focused control, Tab goes on from where that control was. Ctrl+Tab and Cmd+Tab are left to the browser. Without a handler that cancels it, Tab still goes around inside the `Modal`.

After `event.stopPropagation()` the browser moves the focus. The controls behind the `Modal` are inert, but from the last control Tab goes on to a control outside the root if the page has one, and otherwise out of the page. Safari passes over buttons then, as it does everywhere unless the user changes that.
