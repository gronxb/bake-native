---
"@bake-native/core": minor
---

**Breaking:** on macOS and Windows, a `TextInput` with no padding and no border no longer gets 6 px above and below and 8 px at the sides from the host. Its text starts at the edge of the field, as in a browser and on iOS and Android. If a field needs space there, give it a `padding` in your styles.
