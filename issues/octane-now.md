An Octane app that shows a top-level `Date.now()` on its first screen builds without an error, and the build machine's time is stored in the first-screen file. React stops on the same app.

## Smallest app

`src/App.tsrx`:

```tsx
const now = Date.now();

export function App() @{
  <view>
    <text>{String(now)}</text>
  </view>
}
```

`bake build --target android` passes. `dist/android/frame.baked` contains `1797995860280`, the time of the build. Every user would see that old time first.

The same app in React stops with `first-screen-read` at `const now = Date.now();`.

## Expected

- Octane stops with the same error, at the same line.
- Tests cover `Date.now()`, `new Date()` and `Math.random()` at the top level of a module, for both renderers.

Not tried yet: other targets, `new Date()` and `Math.random()`.
