# Tab in an open Modal on the web: small cases for #1742

These scripts press real keys in Chromium. They compare the `Modal` of a checkout with a `<dialog>` that is open with
`showModal()`. The `<dialog>` decides what is right. There is one exception: at its end a `<dialog>` lets the focus
leave the page, and a `Modal` goes round to its first or last control.

## Run

You need a checkout with installed packages and a built CLI (`pnpm install`, `pnpm build`).

    node run.mjs <checkout>

This runs all cases, and then B1 and B2 in real apps with React and with Octane. It needs about one minute.
The exit code is 1 when a case is wrong. With `--no-apps` it runs only the small cases, in a few seconds.

    node random.mjs <first checkout> <second checkout> --seed 31337001 --seconds 50

This makes random screens and handlers. It prints as JSON how often each checkout is wrong, and `worse`: right in the
first checkout and wrong in the second. `smallest` has the smallest screen of each class. The number of screens depends
on the speed of the computer, but the same seed gives the same screens in the same order.

## Files

- `cases.mjs`: the screens, the keys, what the handler does, and the expected answers.
- `page.js`: builds a screen in the page. `apps.mjs`: the two real apps. `lib.mjs`: builds the script of a checkout.

## The classes

- **issue**: the table of the issue, and going round at the ends.
- **B1**: during Tab, a handler removes, hides or disables the control that has the focus, or calls `blur()` on it.
  A `<dialog>` goes on from the old place. An example is a field that ends its edit on Tab.
- **B2**: a handler calls `stopPropagation()`, and the Modal has a scrolled `List`. The slots of the List stand in
  another order in the document than on the screen. Then the browser moves the focus in the order of the document.
  Without `stopPropagation()` this does not happen.
- **end**: after `stopPropagation()` at the last control, the focus can go to a control of the host page or of another
  root. In a `<dialog>` it cannot, because the rest of the page is inert.
- **roots**: a root inside the Modal of another root, two roots, and a root in a shadow root.
- **focus**: a handler gives the focus to a control of the host page.

## Results

Parent is d4ed89b555b4. Head is eb68380e3a49. Chromium 159.

| Group | Cases | Wrong at parent | Wrong at head |
|---|---|---|---|
| issue | 7 | 3 | 0 |
| B1 | 12 | 0 | 11 |
| B2 | 3 | 0 | 2 |
| end | 3 | 3 | 3 |
| roots | 3 | 2 | 2 |
| focus | 1 | 1 | 1 |
| real apps | 8 | 0 | 6 |

In "end" the parent goes round, which is not what a `<dialog>` does, but the focus stays in the Modal. At head it
leaves the Modal. The wrong cases of "roots" and "focus" are wrong at both commits, and the shadow root is the same at both.

Random screens, seeds 31337001 and 31337002, 6621 screens. "Worse" is right at parent and wrong at head. "Repaired" is the opposite.

| The handler, during the key press | Screens | Worse | Repaired |
|---|---|---|---|
| does nothing | 553 | 0 % | 0 % |
| does nothing, scrolled List | 551 | 0 % | 0 % |
| cancels | 553 | 0 % | 100 % |
| gives the focus to a control of the Modal | 551 | 0 % | 85.7 % |
| gives the focus to a control outside | 551 | 0 % | 12.7 % |
| removes the focused control | 553 | 33.3 % | 0 % |
| removes it, scrolled List | 551 | 50.5 % | 0 % |
| calls `blur()` | 553 | 60.2 % | 0 % |
| hides it | 551 | 33.0 % | 0 % |
| disables it | 552 | 15.8 % | 1.1 % |
| calls `stopPropagation()` | 551 | 0 % | 12.2 % |
| calls `stopPropagation()`, scrolled List | 551 | 23.4 % | 1.3 % |
| **all** | 6621 | 18.0 % | 17.7 % |

The handlers are on the element, the Modal, `document` and `window`, in both phases.
In `<dialog>` a disabled text field keeps the focus, and a disabled button does not.
