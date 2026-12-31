---
"bake-native": patch
---

Install native globals before loading app dependencies so libraries that capture Headers during import can make their first request.
