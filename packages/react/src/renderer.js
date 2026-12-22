import { mountNative } from '@bake-native/core/host-runtime';
import { reactRenderer } from './native-reconciler.js';

export { reactRenderer };

export function mount(App) {
  // This test branch only (tests/no-touch/plain): an app without React brings its own adapter.
  return mountNative(App, App.adapter ?? reactRenderer);
}
