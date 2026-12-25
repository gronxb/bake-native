---
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** On the web, the box around each screen of a `ScreenStack` is now a flex column, as on iOS, Android, macOS and Windows. The same is true for the screens of both router packages.

Before, a page with `flex: 1` at its root was only as high as its content. Now it fills the screen.

Some other pages look different on the web. They now look as on the other targets:

| Root of the page | Before | Now |
| --- | --- | --- |
| `overflow: auto` with long content | as high as the content | as high as the screen, and scrolls itself |
| `height: 2000px` with little content | 2000 px | as high as the screen |
| `display: inline-block` | as wide as its content | as wide as the screen |

To keep the old height, add `flexShrink: 0` to the root of the page. For the old width, add `alignSelf: 'flex-start'`. A page with long content and no `overflow` keeps its height, and the screen scrolls as before.
