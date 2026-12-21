import type { DeviceProvider } from '@e2e-dev/mobile';

export type Env = Readonly<Record<string, string | undefined>>;

export type ControlName = 'local' | 'expo';

/** What a mobile target module needs from the control layer. */
export interface MobileControl {
  /**
   * What `mobile({ device })` drives: a device by name, a pool of them, a provider that leases
   * hosted devices, or nothing (the engine takes a free booted device).
   */
  device: string | readonly string[] | DeviceProvider | undefined;
  /** Further options of the mobile engine. */
  engineOptions: { session?: string; videoTouches?: boolean };
  /** The app under test. `appPath` only where the engine itself installs it. */
  app: { bundleId: string; appPath?: string };
  /** How many workers these devices serve at once. 0 when the control layer cannot know. */
  pool: number;
}

export interface ControlLayer {
  name: ControlName;
  ios: MobileControl;
  android: MobileControl;
  /**
   * What the runner's main process does before any worker starts, when this invocation drives a
   * mobile target of this layer. Loading a config for `e2e list`, in a worker, or for another
   * target does nothing.
   */
  prepareRun(argv?: readonly string[]): void | Promise<void>;
}
