---
'bake-native': patch
---

An `import()` of a module that threw while it loaded now rejects each time with the same error, as in a browser. Before, the second `import()` gave a module with only a part of its exports.
