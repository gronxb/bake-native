# @bake-native/testing-octane

Component tests for BakeNative Octane apps. `render`, queries, `fireEvent` and native module mocks run your `.tsrx` components against BakeNative's real Signal Engine in Node.js, with no browser, jsdom or device.

## Install

```sh
npm install -D vitest @bake-native/testing-octane
```

## Configure Vitest

`octaneTestPlugin()` compiles `.tsrx` files for the test. Required native specs (`getEnforcing`, such as the starter's `Linking`) are read when the module loads, so mock them in a setup file:

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';
import { octaneTestPlugin } from '@bake-native/testing-octane';

export default defineConfig({ plugins: [octaneTestPlugin()], test: { setupFiles: ['./src/test-setup.ts'] } });
```

```ts
// src/test-setup.ts
import { mockNativeModule } from '@bake-native/testing-octane';

mockNativeModule('Linking', { openURL: async () => {} });
```

## Write a test

```ts
// src/App.test.ts
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@bake-native/testing-octane';
import { App } from './App.tsrx';

afterEach(cleanup);

test('Increment raises the count', async () => {
  render(App, { platform: 'ios' });
  fireEvent.press(screen.getByRole('button', { name: 'Increment' }));
  await waitFor(() => expect(screen.getByText('1')).toBeTruthy());
});
```

The package also provides the native `requestAnimationFrame` and `cancelAnimationFrame` globals that Node.js lacks. It leaves them alone if your environment already has them.

Guide: https://bake-native.com/docs/testing
