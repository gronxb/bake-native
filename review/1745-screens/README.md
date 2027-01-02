# Screens for the rule `first-screen-empty`

`bake build` refuses a first screen that shows nothing. It may do that only when the screen can draw nothing on any
device: at no window size, in no color mode, in no state such as `:hover`, and at no moment of an animation.
This folder has 243 small screens that test this. Some look empty but can draw. Others really are empty.

## Run it

```
node regress.mjs <worktree> <output folder> [group,group]
```

- `<worktree>` is a clone of this repository after `pnpm install` and `pnpm build`. The build needs `bake-css-lint`:
  without a ready one, `bake` builds it with Cargo.
- `<output folder>` can be new. The script writes `results.json` there. It makes its test apps there too, and removes them.
- The third argument runs only some groups, for example `components,states`. Without it, all groups run.
- Node: tested with 24.22.1. The worktree itself needs 22.22.2 or later.
- Time: 5 minutes 23 seconds for all groups on a Mac with 8 cores that was also doing other work.
- The exit code is 0 when every answer is right, 1 when one is wrong or a build stops for another reason, and 2 for wrong arguments.

Each group is one app with one route for each screen. The script builds it with React and with Octane, for iOS, Android,
macOS and Windows. It needs no browser and no device.

## Expected answers

| `expected` | Meaning |
|---|---|
| `pass` | The screen can draw somewhere, so the build must not refuse it |
| `refuse` | The screen never draws, and the build must say so |
| `either` | Both answers are fine. `reason` says why |

A screen that only a state can show (`:hover`, `:active`, `:focus`) can draw, so it must pass.

Three screens make the build stop earlier, with another error: a boundary that catches an error in the first render
(two screens), and a portal in the first render. Their group has `stops`, a part of that error, and the script accepts it.

## Files

- `regress.mjs`: the script.
- `screens.json`: `groups` has the CSS, the shared code and the settings of each app. `screens` has the source and the expected answer of each screen.
- `chromium.json`: how many colors Chromium shows, by window size and color mode. 1 means that nothing is drawn.
  `plain` is the page as it loads. `hover`, `active` and `focus` are the page in that state.
  For an animation it is the largest number of three moments: start, middle and end.
  Screens without a number have a `note`. The component screens were measured in a React web build, the others as plain HTML.
  The script does not read this file.

## Result at dc25cccb831f

85 of the 243 screens got a wrong answer. Counted for each renderer and target, 1172 answers were right, 676 were wrong,
and for 88 either answer is fine. No build stopped for an unexpected reason.

| Class | Screens wrong | What the build refused, although it can draw |
|---|---|---|
| B1 | 24 | An `animation` that only a condition adds to something hidden |
| B2 | 18 | An `outline` without a color, or with `currentcolor` |
| B3 | 16 | A system color, `currentcolor` or a border without a color, with `color-scheme: light dark` |
| B4 | 7 | A `color-scheme` in a condition |
| B5 | 1 | A comment in `var()` in the `style` attribute |
| B6 | 1 | Text of U+1680, a space that draws a line |
| B7 | 1 | A `<Header>` with a title and a hidden item (iOS and Android only) |
| B8 | 8 | A box or text that only `:hover`, `:active` or `:focus` shows |
| B9 | 9 | An `em` or `rem` line width, where a condition changes the font size |

The screen `white/impInline` counts as `either`. It has `display: none` in the `style` attribute and `display: flex !important`
in a condition. Chromium draws it. Today's native engine does not, because an inline value wins over `!important` there. That
engine bug will be repaired on its own, and after that the right answer is `pass`.

All 35 screens that must be refused were refused.

Input files at that commit (git blob and tree hashes):

```
cde71c06db4a20940f13870789977e83cb903dd9 native/rust/crates/bake-css/src/conditional.rs
b81958ca8b06ec1458c2e52e629fde91560cd071 native/rust/crates/bake-wasm/src/first_screen.rs
72ac6b23597f74e056fb7a3df67185d29d7a5306 packages/cli/src/first-screen-empty.ts
aabaea2f3d577b954ea687d5b69a968a568e38d3 packages/cli/src/build-preview.ts
60ea5ae518ff38e6623948c96420a814af932ebd native/rust/crates/bake-css-lint/src/main.rs
17309fee2cbd0eccdccf781a76d4b944a3bc56cd native/rust/crates/bake-core/src/doc/commit.rs
46fab20e67797db04db5b9874baacf1629d1594f native/rust/crates/bake-core/src/doc/page_style.rs
d5373f252929647b34aee9efdc519d0b1a8df201 native/rust/crates/bake-wasm/src/session.rs
9b35b870ed2cef3e9840a858371a800069d000d9 native/rust/crates/bake-core
ea1a644c5f6b2804706b27079ba00f8bcad7ba9d native/rust/crates/bake-css
e929200fee644e957b12dc2169fdea73f9e106a6 native/rust/crates/bake-wasm
34ca7a8815a214d31900999ca9fb291e8251467d packages/cli/src
b694b66f47a897487b7e73559461ae84599b05bd packages/core/src
dc534a82c95748795670b4d3c0b1d88589b72248 packages/compiler/src
e736578e18f0585e26a5385f1f1f7f8079c12c50 packages/react/src
96f8e84a05d4bed35144a1844de4df6ee09521b9 packages/octane/src
```

## Limits

- No device and no simulator was used. Chromium is the reference.
- The two header screens and the three portal screens have no Chromium number. Their expected answers come from the code.
