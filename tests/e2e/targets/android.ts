import { mobile } from '@e2e-dev/mobile';
import type { MobileControl } from '../control/index.ts';

/** The Brownfield host on the device the control layer provides. */
export function androidTarget(control: MobileControl) {
  return {
    name: 'android',
    engine: mobile({ platform: 'android', device: control.device, ...control.engineOptions }),
    app: control.app,
  };
}
