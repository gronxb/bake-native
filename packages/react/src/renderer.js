import { mountNative } from '@bake-native/core/host-runtime';
import { reactRenderer } from './native-reconciler.js';

export { reactRenderer };

export function mount(App) {
  return mountNative(App, reactRenderer);
}
