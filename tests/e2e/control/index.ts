// The control layer: where a mobile target's device comes from. E2E_CONTROL picks it, and only
// tests/e2e/control and tests/e2e/targets know which one is active: a spec never does.
import { expoControl } from './expo.ts';
import { localControl } from './local.ts';
import type { ControlLayer, ControlName, Env } from './types.ts';

export type { ControlLayer, ControlName, MobileControl } from './types.ts';

const LAYERS: Record<ControlName, (env: Env) => ControlLayer> = { local: localControl, expo: expoControl };

/** `local` unless E2E_CONTROL names another layer. A name this does not know is an error. */
export function controlName(env: Env = process.env): ControlName {
  const name = env.E2E_CONTROL?.trim() || 'local';
  if (!Object.hasOwn(LAYERS, name)) {
    throw new Error(`E2E_CONTROL=${name}: unknown control layer (expected ${Object.keys(LAYERS).join(' or ')})`);
  }
  return name as ControlName;
}

export function controlLayer(env: Env = process.env): ControlLayer {
  return LAYERS[controlName(env)](env);
}
