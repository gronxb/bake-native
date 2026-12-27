---
"@bake-native/core": patch
---

A word stays whole where it does in a browser: the minus of "-12,000", the "." after a Korean or Chinese character, the hyphen of "가-나". A text could get a box that is too narrow for such a piece, and the host then cut it. The other way round, a text with "–", "—", "?" or emoji side by side can now get as narrow as in a browser. `word-break: break-all` and `keep-all` break at the places of a browser too: "$64,231.50" keeps its "$" with the first digit.
