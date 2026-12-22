---
"@bake-native/core": patch
---

Align mobile page viewport height (`100vh`, `useWindowDimensions().height`, `Dimensions.get('window').height`, `position: fixed; bottom: 0`, and layout dumps) on iOS and Android so opaque host-drawn navigation headers subtract their bar height while transparent and hidden headers preserve the full root height, and commit iOS large-title collapse/expand cleanly on scroll settle. Android delivers `resize` to JS again, once per settled size and never from inside a commit. New window insets and a host bar that comes or goes publish the page size once, after the layout they cause.
