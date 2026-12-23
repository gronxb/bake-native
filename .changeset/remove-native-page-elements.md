---
"@bake-native/core": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"bake-native": minor
---

**Breaking change.** Native builds no longer emulate `document.documentElement` or `document.body` and now fail closed on literal and dynamic reads or writes (and throw a `TypeError` on dynamic native access instead of silently dropping writes). Several native roots can share one app, so a global `html`/`body` element has no clear owner. Web builds and `*.web.*` files continue to use the real DOM.

Put theme classes or CSS custom properties on your app's top `<View>` (React) or `<view>` (Octane), and use the `Appearance` API for light and dark mode.

Before:

```tsx
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';

export function App() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  return (
    <View className="app">
      <Pressable onPress={() => setDark((value) => !value)}>
        <Text>Toggle theme</Text>
      </Pressable>
    </View>
  );
}
```

After:

```tsx
import { useState } from 'react';
import { Appearance, Pressable, Text, View, useColorScheme } from '@bake-native/react';

export function App() {
  const systemScheme = useColorScheme();
  const [override, setOverride] = useState<'light' | 'dark' | null>(null);
  const dark = (override ?? systemScheme) === 'dark';

  function toggleTheme() {
    const next = dark ? 'light' : 'dark';
    setOverride(next);
    Appearance.setColorScheme(next);
  }

  return (
    <View className={dark ? 'app dark' : 'app'}>
      <Pressable onPress={toggleTheme}>
        <Text>Toggle theme</Text>
      </Pressable>
    </View>
  );
}
```

`createPortal` on native targets no longer accepts `document.body` as a container; omit the container (`createPortal(children)`) or render `<Overlay>` / `<Modal>` instead.
