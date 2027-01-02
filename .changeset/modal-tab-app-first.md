---
"@bake-native/core": patch
---

On the web, a key handler of the app now gets Tab before an open `Modal` moves the focus, as in a `<dialog>`. After `event.preventDefault()` the focus stays where it is or where the handler puts it. When the handler removes, hides, disables or blurs the focused control, Tab goes on from where that control was. Ctrl+Tab and Cmd+Tab are left to the browser. Without a handler that cancels it, Tab still goes around inside the `Modal`. In a scrolled `List` without a `Modal`, Tab now follows the rows also after `event.stopPropagation()`.

After `event.stopPropagation()` the browser moves the focus. The controls behind the `Modal` are inert, but from the last control in the browser's own order Tab goes on to a control outside the root if the page has one, and otherwise out of the page. A control with a positive `tabIndex` can be that last one, also when others follow it in the `Modal`. Safari passes over buttons then, as it does everywhere unless the user changes that.

Three rare cases get worse:

- After `event.stopImmediatePropagation()`, on any element or on `window`, the browser moves the focus in an open `Modal` too. Before, the `Modal` did. From the last control Tab then leaves the `Modal`, and in or next to a scrolled `List` it follows the order of the document, which can differ from the order of the rows.
- When a handler sends a Tab event of its own to `document` or to another root while Tab is on its way, the focus can move two rows in a scrolled `List` instead of one. When it sends one that does not bubble to the focused control, the focus now moves once instead of twice.
- When a handler gives the focus to another control, does not call `event.preventDefault()`, and disables the `<input>` or removes the `<select>` that had the focus, Tab now goes on from the other control. Before, the focus stayed on it, as it does in Chromium. A handler that also calls `event.preventDefault()` keeps it there.

One case can stay wrong: in a scrolled `List`, a handler can give the focus to another control and also call `event.stopPropagation()` for that Tab. The browser then goes on from that control in the order of the document, which can differ from the order of the rows. A handler that moves the focus itself should also call `event.preventDefault()`: then the focus stays where the handler put it.
