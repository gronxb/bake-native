---
'@bake-native/compiler': patch
'bake-native': patch
---

`bake dev` on iOS, Android, macOS and Windows no longer rejects Tailwind's `rounded-full` (`border-radius: calc(infinity * 1px)`). Tailwind folds that value to `2147483647px` only in a production build, so `bake build` passed while every `bake dev` build of the shadcn templates failed. The native CSS lowering now folds `calc(±infinity * <length>)` the same way, so dev and build ship the same value.
