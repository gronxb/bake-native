import { mountNative } from '@bake-native/core/host-runtime';
import { reactRenderer } from './native-reconciler.js';

export { reactRenderer };

export function mount(App) {
  // test/550-device-plain only: an app without React brings its own adapter.
  return mountNative(App, App.adapter ?? reactRenderer);
}
