---
'@bake-native/react': patch
---

`TouchableOpacity`, `TouchableHighlight` and `Modal` no longer accept a `ref` they then dropped: in checked builds a `ref` on them now fails with "Unsupported prop", as on `Pressable`. `Modal` also rejects `onLayout`, `animationType` and `onShow`, which never reached the modal.
