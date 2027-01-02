---
"@bake-native/core": patch
---

On the web, a key handler of the app now gets Tab before an open `Modal` moves the focus, as in a `<dialog>`. After `event.preventDefault()` the focus stays where it is or where the handler puts it. When the handler removes, hides, disables or blurs the focused control, Tab goes on from where that control was. Ctrl+Tab and Cmd+Tab are left to the browser. Without a handler that cancels it, Tab still goes around inside the `Modal`.

After `event.stopPropagation()` the browser moves the focus. The controls behind the `Modal` are inert, but from the last control in the browser's own order Tab goes on to a control outside the root if the page has one, and otherwise out of the page. A control with a positive `tabIndex` can be that last one, also when others follow it in the `Modal`. Safari passes over buttons then, as it does everywhere unless the user changes that.

One case gets worse: when a handler of a control in a scrolled `List` inside an open `Modal` calls `event.stopImmediatePropagation()`, Tab now follows the order of the document there, which can differ from the order of the rows. Before, it followed the rows.

In a scrolled `List` without a `Modal`, Tab now follows the rows also after `event.stopPropagation()`.

Another rare case gets worse: when a handler sends a Tab event of its own to `document` while Tab is on its way, the focus can move two rows in a scrolled `List` instead of one. When it sends one that does not bubble to the focused control, the focus now moves once instead of twice.
