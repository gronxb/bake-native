---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

Web Pressables now inherit font size and line height from their parent. ScrollViews respect `flex-shrink` from stylesheets. On desktop, scrolling inside a Modal no longer moves the page behind it, even when a nested ScrollView reaches its end.
