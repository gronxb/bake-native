---
'bake-native': patch
---

Packaged macOS and Windows apps no longer ship `app.js` and `chunks/*.js` next to the Hermes bytecode they were compiled from. The host loads the `.hbc` files, lazy chunks and worker scripts included, and `bake symbolicate` reads `dist/symbols`. This matches what iOS and Android packages already did. A `.js` file with no `.hbc` beside it still ships.
