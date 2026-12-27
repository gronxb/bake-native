---
'@bake-native/core': minor
---

**Breaking change.** A `file:` address in the `src` of an `Image` or a video, or in a background image, is read as a URL on iOS, Android, macOS and Windows, as in a browser: `%20` is a space and `%23` is `#`. Android, macOS and Windows used to take the text as the name of the file, so an address with an encoded name found nothing. An address that a URL would read as another file is refused: `onError` says what to write, for example "write # as %23, ? as %3F". A path without `file:` is still taken as it is.
