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
| Modal, 3 fields | 2 → 3 | 91 → 100.5 µs | 91.5 → 95 µs |
| List, from row to row | 1 → 2 | 15.5 → 29 µs | 16.5 → 30 µs |
| the same, 30 boxes deep | 1 → 2 | 20.5 → 41 µs | 21 → 38.5 µs |
| the same, 1,000 rows in the document | 1 → 2 | 450 → 825 µs | 500 → 850 µs |
| Modal and List, from row to row | 3 → 3 | 124 → 146 µs | 127 → 155.5 µs |
| **List, across the turn** | 1 → 22 | 85 → 130.5 µs | 92.5 → 132.5 µs |
| **the same, 30 boxes deep** | 1 → 76 | 140 → 228.5 µs | 126 → 208.5 µs |
| **the same, 1,000 rows in the document** | 1 → 22 | 1,600 → 2,825 µs | 1,575 → 2,925 µs |
| **Modal and List, across the turn** | 3 → 25 | 123 → 171 µs | 123 → 186 µs |

The turn is the place where the rows of a scrolled List are not in the order of the document.

- **Named exception, Tab across the turn:** it takes longer than the 10 to 35 µs accepted before for one Tab. With only the visible rows in the document the largest value is 0.23 ms for one key, about 1.4 % of a frame at 60 Hz, and only when the key is pressed.
- A handler can stop the event at any node between the control and the window, and only a listener there sees that. So a Tab across the turn has two listeners on each node of its path until it ends. Their number follows the depth, not the number of rows (the same for 10 and 1,000 rows).
- Each Tab looks at the rows of a scrolled List twice. A handler can change `checked` or a CSS rule in between, and no record of the page tells. This is why the time doubles with 1,000 rows in the document. A List normally has only the visible rows there.

### Accepted limits
- After `stopImmediatePropagation()` the browser moves the focus. Before, the Modal did.
- A Tab event that a handler sends to `document` or to another root during Tab can move the focus two rows in a scrolled List.
- A handler gives the focus to another control and also stops that Tab: the browser follows the document from there, not the rows of a scrolled List. This is wrong from the row before the turn, from the control beside the List, and from the last row in that direction. Of 1,049 random screens with such a handler in a Modal, 83 were right before and 855 are now. 1,015 would be right with listeners on the path of every Tab; this was given up for fewer listeners. None of the 160 in between was right before. A handler that also calls `preventDefault()` avoids it (tested).
- It may be worse than before when a handler on `document` or `window` disables the focused text field in the capture phase: 17 of 786 random screens with a handler that disables. A `<dialog>` then gives one of two answers. It gave the answer of before in 65 of 340 tries and never the new one. With buttons in place of the fields it gives the new answer every time.
- **Named exception to the rule "right on main and wrong now blocks":** a handler gives the focus to another control, does not call `preventDefault()`, and disables or removes the control that had it. Fields a, x, b, c, d in a Modal; the handler of x focuses c. Where the focus is after Tab / Shift+Tab:

  | The handler also | Main | Now | `<dialog>`, Chromium 159 | `<dialog>`, WebKit 27.2 |
  |---|---|---|---|---|
  | disables x, an `<input>` | c / c | **d / b** | c / c | d / b |
  | removes x, a `<select>` | c / c | **d / b** | c / c | c / c |
  | does the same to a button or a textarea | c / c | d / b | d / b | d / b |
  | does any of these and calls `preventDefault()` | c / c | c / c | c / c | c / c |

  A handler that moves the focus and does not prevent the Tab lets Tab go on from there: this issue asks for that. For a disabled `<input>` the browsers differ. For a removed `<select>` both stay on c, and the code does not treat these two elements apart. A handler that calls `preventDefault()` is right everywhere (tested).
- **Named exception to the same rule:** a Modal holds only a scrolled List, its last row holds a control k with a positive `tabIndex` and then a control x, and the handler of x removes x. Tab went to k on main, as in a `<dialog>` with the rows in their order, and goes to the first row now. In a scrolled List the order of the rows differs from the order of the document, and the `tabIndex` to go on from is looked for in the document. Of 480 shapes with a List 6 get worse and 69 get better. Of 5,525 random screens 1 got worse at an earlier commit. It does not happen in a List that is not scrolled, or with a control after the List.
- **Named exception to the same rule:** a handler gives the focused control new content (`textContent`) and also takes the focus away or removes its `tabindex`. Only Shift+Tab is wrong. x is a `<div role="button">` with a text:

  | The handler | `<dialog>` | Main | Now |
  |---|---|---|---|
  | a, b, x; x is the last. In the capture phase on `document` or `window`: blurs x and sets its text | x | x | **b** |
  | a, b (`tabIndex` 2), x, c. Anywhere in the bubble phase: sets the text of x and removes its `tabindex` | a | a | **b** |

  In general Chromium goes back to x when its content is new and it has lost the focus, and a Modal goes on to the control before it; in most such screens main was wrong too. In the first row main was right by chance: it took the last control because nothing had the focus. Of 672 such shapes 8 get worse, 4 for each row. Of 5,351 random screens main was wrong on 1,110 and the new code on 198; 8 of these were right on main.

  Two more shapes of the same kind, 4 of 4,900, all with Shift+Tab and a handler on `document`: main and a `<dialog>` go to the last control c, and now Tab goes to the new button N. In `x a b c` with a text field x: `x.blur(); x.before(N); x.textContent = 'n'`. In `a b c x` with x an empty button or box with `tabIndex` 2: `x.append(N); x.blur()`.

  A handler that also calls `preventDefault()` avoids both (measured in Chromium, 80 of 80).
- **Named exception to the same rule:** the user has typed in a field x of several lines, and a handler on `document` or `window` in the capture phase only calls `x.blur()` on Tab. Main and a `<dialog>` start again from one end; now the focus goes to the control next to x. Main was right by chance: nothing had the focus. 8 of 48 shapes, 4 each for `document` and `window`:

  | Controls | Key | Main and `<dialog>` | Now |
  |---|---|---|---|
  | x a b | Tab | x | **a** |
  | a x b | Tab | a | **b** |
  | a x b | Shift+Tab | b | **a** |
  | a b x | Shift+Tab | x | **b** |

- How often the exceptions show, all at the commit of this code apart from its text: of 4,900 shapes with a handler in the bubble phase 4 get worse; of 4,900 in the capture phase 125 (new content in a field and `blur()`, Tab); of 13,760 random screens 12 (7 where the handler gives the focus away, 5 with new content and the focus lost); of 48 lines in real React and Octane apps none.
- Tried and taken back: a range with `selectNodeContents` removes this exception, but then Shift+Tab goes back to a field of several lines after the user has typed in it and the handler calls `blur()`. Main goes to the control before the field, and so does the code now (tested in React and Octane). A `<dialog>` goes to its last control.
- The oracles do not go red when an element that comes in before the focused control takes its place. Their laws say that Tab reaches every control once, not where it goes on. Ordinary tests hold this. Proposed law, not adopted: "For every change that a handler makes around the focused control while it loses the focus, Tab goes on to the control that a `<dialog>` with the same content goes on to."

### Evidence
The commit to take is e004fe0329588a5e7f972cc77771c9fd6320b28d, parent 59045af1e2798d55ca67d3cbb56498fa004c2fa2 (#1720, on #1744 4ad04cc6245d74418f5ee3014f592671f6a043b6). Unless noted, the numbers below are from 2ad998d3b9d27856c3e11a43ef40a019270b6c67, parent 41f8b7b3. Between the two: one more test in `tab-core.test.ts`, and the list in `tools/ci-test-exceptions.json` is also without the entries that #1744 removes. The other eight files are equal by hash.

- Linux, run 53293934402: core, React and Octane 42,608 passed, 1 skipped; `layers-web` and `element-api` 281 passed; rules, names, types and dependencies ok. At the commit to take, on Windows: `element-api/web.test.ts` 10 passed, `tab-core.test.ts` 75 passed, the tests of the CI list 83 passed, types and names ok, rules ok but one test that this PC cannot run (EPERM on a symlink, 109 of 110).
- 48 deliberate wrong changes of the new code: all 48 go red (run 53294753968).
- Gap check of `web-overlay.js`: 334 changes, 320 killed, 14 not owned by an oracle, 0 gaps. Two of the 320 reached the time limit in the full run and were killed when run alone (run 53298046066).
- Gap check of `web-tab-order.js`: 366 changes, 158 killed, **208 gaps**. 78 of them are on lines that this commit writes: the oracles do not see them, ordinary tests do. 77 went red in run 53295939523; the last one (`if (next)` always true) goes red with the added test. 35 gaps on older lines are seen by no test that was run; they are not part of this change.

Found beside it, not changed here: Tab passes over the other controls of an open shadow root in a Modal. Main does too.

Source: https://github.com/gronxb/bake-native/issues/1162.

```bakery
{"paths":[".changeset/modal-tab-app-first.md","packages/core/src/overlay.oracle.test.ts","packages/core/src/web-overlay.js","packages/core/src/web-roots.oracle.test.ts","packages/core/src/web-tab-order.js","packages/core/test/overlay-page-oracle.ts","tests/e2e/element-api/web.test.ts","tests/e2e/layers-web/modal-tab.test.ts","tests/e2e/layers-web/tab-core.test.ts","tools/ci-test-exceptions.json"],"devices":[],"dependsOn":[1735]}
```
