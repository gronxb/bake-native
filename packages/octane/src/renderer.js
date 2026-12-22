import { createUniversalStyleRegistry } from 'octane/universal/native';
import { NO_DIRECT } from '@bake-native/core/host';
import { mountNative, sendStyles } from '@bake-native/core/host-runtime';
import { octaneRenderer } from './octane-renderer.js';

export const registerUniversalStyles = createUniversalStyleRegistry(sendStyles);
export { octaneRenderer };

// bake.config.ts direct.exclude: `bake build` wraps those files' style values in this (build.ts).
if (typeof __BAKE_DIRECT__ !== 'undefined' && __BAKE_DIRECT__)
  globalThis.__bakeNoDirect = (style) => {
    // Not enumerable: Octane's copies of the style ({...style}) do not carry it to the host.
    if (style !== null && typeof style === 'object' && !Object.isFrozen(style))
      Object.defineProperty(style, NO_DIRECT, { value: true });
    return style;
  };

export function mount(App) {
  return mountNative(App, octaneRenderer);
}
