---
"@bake-native/core": patch
---

Keep a dark `position: fixed` layer inside an embedded card on iOS and Android. It dimmed the whole screen and took the taps on the app's own views around the card. A root that is the whole page still dims the status, navigation and tab bars. An app's own toolbar above the page is not dimmed any more, because the page does not own it.
