// The Octane version of packages/react-router/src/prevent-dismiss.test.ts, compiled as a native build compiles it.
import { expect, test } from 'vitest';
import { bundleNative } from '../../octane/test/native-bundle.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a screen of the router is held while its text is not saved, and hears of each try with its newest state', async () => {
  const code = await bundleNative('../../octane-router/test/note-app.tsrx', 'ios', /\/octane(\/(ui|screens))?$/);
  const urls: Record<string, string> = {
    '@bake-native/testing-octane': new URL('../../testing-octane/src/index.js', import.meta.url).href,
    octane: import.meta.resolve('octane/universal/native'),
    'bake:renderer': import.meta.resolve('octane/universal/native'),
  };
  const linked = code
    .replace(/import\s*"[^"]+\.css";/g, '')
    .replace(/(from\s*|import\s*)"([^"]+)"/g, (_, before, id) => {
      return before + JSON.stringify(urls[id] ?? import.meta.resolve(id));
    });
  const app = await import('data:text/javascript,' + encodeURIComponent(linked));

  const calls: unknown[][] = [];
  const log =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  app.registerWebModule('BakeNativeScreen', {
    push: (id: string) => log('push')(id),
    pop: log('pop'),
    reset: log('reset'),
    preventDismiss: log('preventDismiss'),
  });
  app.render(app.App, { platform: 'ios' });
  await settle();
  const event = async (name: string, id: unknown) => {
    app.emitHostEvent(`BakeNativeScreen.${name}`, id);
    await settle();
  };
  const press = async (name: string) => {
    app.fireEvent.press(app.screen.getByRole('button', { name }));
    await settle();
  };

  await press('Write');
  const id = calls.find(([name]) => name === 'push')?.[1];
  await event('entered', id);
  await press('Type');
  await event('prevented', id);
  await event('prevented', id);
  expect(app.screen.getByText('tries 2')).toBeTruthy();
  await press('Save');
  expect(calls.filter(([name]) => name === 'preventDismiss')).toEqual([
    ['preventDismiss', id, true],
    ['preventDismiss', id, false],
  ]);
  await event('popped', id);
  expect(app.router.canGoBack()).toBe(false);
});
