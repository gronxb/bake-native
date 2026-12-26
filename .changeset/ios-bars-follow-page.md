---
"@bake-native/core": minor
"create-bake-app": patch
---

**Breaking change.** An app may look different after the update:

- **iOS: light text in the bars** now needs `color-scheme: dark` or a dark page.
- **iOS and Android: the area around the page** is no longer colored by a partly transparent color, or by the color of a box under its picture.

On iOS, the text of the header, tab bar and status bar, and the keyboard, follow the page they are over, in light and in dark mode. Before, a dark page already made the bars dark, but over a light page the header and tab bar followed the system's light or dark mode. A light page in a dark system no longer gets a white title. An open keyboard changes at the next focus.

For light bar text, put `color-scheme: dark` on `html` or paint the page dark: a dark system alone no longer does it.

On iOS and Android, the color around the page, such as under the status bar, comes from the same box as the text color of the bars. It is the opaque color of a box that fills the page, an inner box before the one around it, else that of a box around the page, else that of `html` or `body`, else the canvas. A page painted on a full-size wrapper now colors it over a `body` with another color. A partly transparent color, on a box, `html` or `body`, no longer does. A box with a gradient or an image over its color gives no color any more, where Android used the color under the picture. An iOS page with `color-scheme: dark` and no color now has a dark canvas instead of a white one.

On iOS, a page pushed onto the stack that has no color of its own no longer shows the color of your first page. It shows the color your host app gave the root view, else the canvas, which is white. If your first page is dark, light text on the next one is then on white. Put `color-scheme: dark` on `html`, or give `html`, `body` or that page a color.

A navigation bar the host app styled keeps its look over light and dark pages. A bar with only a `tintColor` keeps its button color. Before, a dark page replaced both while it was open. Set `syncsHostSystemChrome` to let the page style the bar.

A dark page no longer makes the host app's view controller dark, only its own root view. Alerts, sheets and the built-in share sheet follow the page.

On iOS 26 and later, a light page in a dark system no longer turns the buttons black in a host that set `syncsHostSystemChrome`. They keep the app's `tintColor`.

New iOS apps set the status bar text from the page, also under a `Header`. To get this in an app you made before, change two places in `ios/App/App.swift`:

1. In `RootViewController`, add `override var preferredStatusBarStyle: UIStatusBarStyle { rootView.preferredStatusBarStyle }`. In its `viewDidLoad`, add `rootView.onPreferredChromeStyleChanged = { [weak self] in self?.setNeedsStatusBarAppearanceUpdate() }`.
2. Add this class, and create it in `SceneDelegate` in place of `UINavigationController`:

```swift
final class NavigationController: UINavigationController {
  override var childForStatusBarStyle: UIViewController? { topViewController }
}
```

An app with its own navigation controller subclass adds the property there. See [the status bar in the Swift API](https://bake-native.com/docs/reference/swift-api#system-bars).
