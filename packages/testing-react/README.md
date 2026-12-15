# @bake-native/testing-react

Component tests for BakeNative React apps. `render`, queries, `fireEvent` and native module mocks run your components against BakeNative's real Signal Engine in Node.js, with no browser, jsdom or device.

## Install

```sh
npm install -D vitest @bake-native/testing-react
```

## Write a test

```tsx
// src/App.test.tsx
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@bake-native/testing-react';
import App from './App';

afterEach(cleanup);

test('Increment raises the count', () => {
  render(<App />, { platform: 'ios' });
  fireEvent.press(screen.getByRole('button', { name: 'Increment' }));
  expect(screen.getByText('1')).toBeTruthy();
});
```

Required native specs (`getEnforcing`, such as the starter's `Linking`) are read when the module loads, so mock them in a setup file:

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { setupFiles: ['./src/test-setup.ts'] } });
```

```ts
// src/test-setup.ts
import { mockNativeModule } from '@bake-native/testing-react';

mockNativeModule('Linking', { openURL: async () => {} });
```

The package also provides the native `requestAnimationFrame` and `cancelAnimationFrame` globals that Node.js lacks. It leaves them alone if your environment already has them.

Guide: https://bake-native.com/docs/testing
