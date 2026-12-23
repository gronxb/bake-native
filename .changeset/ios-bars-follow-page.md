---
"@bake-native/core": patch
"create-bake-app": patch
---

On iOS, the text of the header, tab bar and status bar, and the keyboard, follow the page they are over instead of the system's light or dark mode. A light page in a dark system no longer gets a white title. An open keyboard changes at the next focus.

A navigation bar the host app styled keeps its look over light and dark pages. A bar with only a `tintColor` keeps its button color. Before, a dark page replaced both while it was open. Set `syncsHostSystemChrome` to let the page style the bar.

A dark page no longer makes the host app's view controller dark, only its own root view. Alerts, sheets and the share sheet a page opens follow the page.

New iOS apps return `rootView.preferredStatusBarStyle` from their view controller. Add the same to an existing app.
