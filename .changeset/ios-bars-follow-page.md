---
"@bake-native/core": patch
"create-bake-app": patch
---

On iOS, the text of the header, tab bar and status bar, and the keyboard, follow the page they are over instead of the system's light or dark mode. A light page in a dark system no longer gets a white title. An open keyboard changes at the next focus.

The color around the page, such as under the status bar, comes from the same box as the text color of the bars. A page painted on a full-size wrapper now colors it over a `body` with another color, and a partly transparent one does not. The same holds for `body`: a background color with an alpha between 0.5 and 1 used to paint the area around the page and no longer does.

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
