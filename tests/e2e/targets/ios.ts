import { mobile } from '@e2e-dev/mobile';
import type { MobileControl } from '../control/index.ts';

/** The Brownfield host on the device the control layer provides. */
export function iosTarget(control: MobileControl) {
  return {
    name: 'ios',
    engine: mobile({ platform: 'ios', device: control.device, ...control.engineOptions }),
    app: control.app,
  };
}
