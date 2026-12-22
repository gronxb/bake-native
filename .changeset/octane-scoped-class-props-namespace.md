---
"@bake-native/octane": patch
---

Scoped `<style>` rules in Octane `.tsrx` components now also apply to secondary `*Class` / `*ClassName` props (such as `contentContainerClass` and `contentContainerClassName`) and namespace-imported BakeNative primitives (`import * as Bake from '@bake-native/octane'; <Bake.View />`) on both web and native targets.
