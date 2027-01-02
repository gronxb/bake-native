On the web, an open `Modal` moves the focus for Tab before any key handler of the app runs, and the event is already canceled then. So an app cannot prevent Tab or choose another target. A `<dialog>` in Chromium 159 lets the handler decide. React and Octane behave the same.

Measured on main 883f12d4746eb8bd3d02bc9e919cc67646c55875 with buttons a, b, c, Tab pressed on a unless noted:

| Handler of the app | `<dialog>` | Modal today |
|---|---|---|
| nothing | b | b |
| `preventDefault()` | a | **b** |
| prevents and focuses c | c, one focus change | c, **two**, by way of b |
| focuses b, prevents nothing | c | **b** |
| on `document`: from c go to a; Tab on b | c | **a** |

Cause: `listen()` in `web-overlay.js` registers `keydown` on the container in the capture phase. `web-tab-order.js` already has a listener on `window` for `List`; a Modal can use the same one.

### Acceptance
- Reproduce on the base first. If it does not fail there, stop and report that instead of changing code.
- Each row of the table equals `<dialog>`, in React and Octane. At the last element, Tab still goes to the first one of the Modal.
- After a canceled Tab the focus does not move. When a handler removes, hides, disables or blurs the focused control, Tab goes on from where that control was.
- After a handler that calls `stopPropagation()`, the focus stays in the Modal as long as an element follows; what happens at the end is a limit that the changeset names.
- Check also: a Modal in a Modal, a scrolled `List` in a Modal, Shift+Tab, several positive `tabIndex`, and an input method that is composing.
- `tests/e2e/element-api/web.test.ts` passes and leaves the list `failing` in `tools/ci-test-exceptions.json`. Its line "focus returns to the trigger" may move to the moment when the dialog is gone. In its place, check that the focus is inside the dialog while it closes.
- The model page of the overlay oracles may deliver Tab up to `window`, as a browser does. No law is added or changed.
- No listener stays behind after Tab and after the Modal closes, and keys other than Tab cost the same.
- Include a patch changeset. Record the SHA and counts.

### Accepted costs
Keydown listeners of the core that run for one Tab, and its time. Chromium on a Windows PC, 10 rows unless noted, no other job of ours running (a game was open). Parent 41f8b7b3 and the new code in turns; the median of each of two runs:

| Tab | Listeners | Run 1 | Run 2 |
|---|---|---|---|
| Modal, 3 fields | 2 → 3 | 85 → 94 µs | 75.5 → 80 µs |
| List, from row to row | 1 → 2 | 13.5 → 26 µs | 13.5 → 25 µs |
| the same, 30 boxes deep | 1 → 2 | 18 → 35 µs | 18 → 35 µs |
| the same, 1,000 rows in the document | 1 → 2 | 400 → 775 µs | 425 → 775 µs |
| Modal and List, from row to row | 3 → 3 | 106.5 → 128 µs | 105 → 123 µs |
| **List, across the turn** | 1 → 22 | 76 → 114 µs | 79.5 → 114.5 µs |
| **the same, 30 boxes deep** | 1 → 76 | 101 → 185 µs | 99.5 → 186 µs |
| **the same, 1,000 rows in the document** | 1 → 22 | 1,475 → 2,675 µs | 1,550 → 2,775 µs |
| **Modal and List, across the turn** | 3 → 25 | 100 → 151 µs | 103.5 → 145 µs |

The turn is the place where the rows of a scrolled List are not in the order of the document.

- **Named exception, Tab across the turn:** it takes longer than the 10 to 35 µs accepted before for one Tab. With only the visible rows in the document the largest value is 0.19 ms for one key, about 1 % of a frame at 60 Hz, and only when the key is pressed.
- A handler can stop the event at any node between the control and the window, and only a listener there sees that. So a Tab across the turn has two listeners on each node of its path until it ends. Their number follows the depth, not the number of rows (the same for 10 and 1,000 rows).
- Each Tab looks at the rows of a scrolled List twice. A handler can change `checked` or a CSS rule in between, and no record of the page tells. This is why the time doubles with 1,000 rows in the document. A List normally has only the visible rows there.

### Accepted limits
- After `stopImmediatePropagation()` the browser moves the focus. Before, the Modal did.
- A Tab event that a handler sends to `document` or to another root during Tab can move the focus two rows in a scrolled List.
- A handler gives the focus to another control and also stops that Tab: the browser follows the document from there, not the rows of a scrolled List. This is wrong from the row before the turn, from the control beside the List, and from the last row in that direction. Of 1,049 random screens with such a handler in a Modal, 83 were right before and 855 are now. 1,015 would be right with listeners on the path of every Tab; this was given up for fewer listeners. None of the 160 in between was right before. A handler that also calls `preventDefault()` avoids it (tested).
- It may be worse than before when a handler on `document` or `window` disables the focused text field in the capture phase: 17 of 786 random screens with a handler that disables. A `<dialog>` then gives one of two answers. It gave the answer of before in 65 of 340 tries and never the new one. With buttons in place of the fields it gives the new answer every time.

Found beside it, not changed here: Tab passes over the other controls of an open shadow root in a Modal. Main does too.

Source: https://github.com/gronxb/bake-native/issues/1162.

```bakery
{"paths":[".changeset/modal-tab-app-first.md","packages/core/src/overlay.oracle.test.ts","packages/core/src/web-overlay.js","packages/core/src/web-roots.oracle.test.ts","packages/core/src/web-tab-order.js","packages/core/test/overlay-page-oracle.ts","tests/e2e/element-api/web.test.ts","tests/e2e/layers-web/modal-tab.test.ts","tests/e2e/layers-web/tab-core.test.ts","tools/ci-test-exceptions.json"],"devices":[],"dependsOn":[1735]}
```
