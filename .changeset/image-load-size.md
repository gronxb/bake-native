---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** The size of a loaded image stands on `event.target`, as on the web.

- **`onLoad` reads `event.target.naturalWidth` and `event.target.naturalHeight`**, in CSS px. On macOS and Windows the size stood on the event itself (`event.naturalWidth`), which no browser does; that is gone. After `onError` both are 0.
- **`onLoad` and `onError` of `<Image>` have a type**, `ImageLoadEvent`, in React and Octane. The event was `unknown`.

iOS and Android do not send the size yet: there both are 0.
