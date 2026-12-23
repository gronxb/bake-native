---
'@bake-native/core': patch
---

Android: a `<WebView>` keeps its page, with what the user typed there, while another screen covers it and when a modal opens or closes around it. The page pauses while it is out of the window, and ends with its node or its root.
