// pcAndroid: a DeviceProvider for the Android emulator on the Windows PC. See providers.ts.
// Structurally an @e2e-dev/mobile DeviceProvider (this package does not depend on @e2e-dev/mobile).

export const PC_ANDROID_DEFAULTS: {
  readonly baseUrl: string;
  readonly baseUrlEnv: string;
  readonly serialEnv: string;
  readonly tokenEnv: string;
};
export const AGENT_DEVICE_RPC_PROTOCOL: number;
export function resolveCloudBinary(explicit: string | undefined, env: Record<string, string | undefined>): string;
export function bridgeCliArgs(
  request: { command: string; positionals?: readonly unknown[]; input?: any; flags?: Record<string, unknown> },
  sessionName: string,
): string[];
export function sessionSetupCommands(platform: string, sessionName: string): string[][];
export function buildCliArgs(
  command: string,
  positionals: readonly unknown[],
  flags: Record<string, unknown> | undefined,
  sessionName: string,
): string[];
export function isTailnetHost(hostname: string): boolean;
export function checkDaemonUrl(url: string): URL;

export interface PcAndroidOptions {
  serial?: string;
  baseUrl?: string;
  serialEnv?: string;
  tokenEnv?: string;
  checkVersion?: boolean;
  fetch?: typeof fetch;
}

export interface PcAndroidLease {
  readonly id: string;
  readonly daemon: { baseUrl: string; authToken: string };
  readonly deviceId: string;
}

export interface PcAndroidProvider {
  readonly name: 'pc-android';
  acquire(request: {
    platform: string;
    targetName: string;
    slots: number;
    agentDeviceVersion: string;
    env: Readonly<Record<string, string | undefined>>;
    signal: AbortSignal;
    log: (line: string) => void;
  }): Promise<PcAndroidLease>;
  release(lease: PcAndroidLease, context: { log: (line: string) => void }): Promise<void>;
}

export function pcAndroid(options?: PcAndroidOptions): PcAndroidProvider;

export const AGENT_DEVICE_CLOUD_DEFAULTS: {
  readonly stateDirEnv: string;
  readonly defaultStateDir: string;
  readonly iosSessionsEnv: string;
  readonly androidSessionsEnv: string;
  readonly vendorEnv: string;
  readonly iosDeviceEnv: string;
  readonly iosOsEnv: string;
  readonly androidDeviceEnv: string;
  readonly androidOsEnv: string;
};

export interface AgentDeviceCloudOptions {
  sessions?: string | readonly string[];
  overflow?: boolean;
  appPath?: string;
  bundleId?: string;
  vendor?: string;
  device?: string;
  os?: string;
  stateDir?: string;
  binary?: string;
  maxMinutes?: number;
  maxUsd?: number;
}

export interface AgentDeviceCloudLease {
  readonly id: string;
  readonly daemon: {
    readonly baseUrl: string;
    readonly authToken: string;
  };
}

export interface AgentDeviceCloudProvider {
  readonly name: 'agent-device-cloud';
  acquire(request: {
    platform: string;
    runId: string;
    targetName: string;
    slot: number;
    slots: number;
    env: Readonly<Record<string, string | undefined>>;
    signal: AbortSignal;
    log: (line: string) => void;
  }): Promise<AgentDeviceCloudLease>;
  release(
    lease: AgentDeviceCloudLease,
    context: { env: Readonly<Record<string, string | undefined>>; timeoutMs?: number; log: (line: string) => void },
  ): Promise<void>;
}

export function findAgentDeviceCloudSession(
  sessionName: string,
  rootStateDir?: string,
): {
  stateDir: string;
  lease: { leaseId: string; tenantId?: string; runId?: string; backend: string; leaseProvider?: string };
  deadlineAt?: string;
} | null;

export function localCaptureDevice(
  platform: string,
  sessionName: string,
  record: { deviceKey?: unknown } | null,
  env: Record<string, string | undefined>,
  exists?: (path: string) => boolean,
): string | undefined;
export function agentDeviceCloud(options?: AgentDeviceCloudOptions): AgentDeviceCloudProvider;

export function isApksimSerial(serial: string): boolean;
export function isApksimDevicePool(device: string | readonly string[] | undefined): boolean;

export interface ApksimAndroidOptions {
  serials: string | readonly string[];
  appPath?: string;
  bundleId?: string;
  binary?: string;
}

export interface ApksimAndroidLease {
  readonly id: string;
  readonly daemon: {
    readonly baseUrl: string;
    readonly authToken: string;
  };
}

export interface ApksimAndroidProvider {
  readonly name: 'apksim-android';
  acquire(request: {
    platform: string;
    runId: string;
    targetName: string;
    slot: number;
    slots: number;
    agentDeviceVersion?: string;
    env: Readonly<Record<string, string | undefined>>;
    signal: AbortSignal;
    log: (line: string) => void;
  }): Promise<ApksimAndroidLease>;
  release(
    lease: ApksimAndroidLease,
    context: { env: Readonly<Record<string, string | undefined>>; timeoutMs?: number; log: (line: string) => void },
  ): Promise<void>;
}

export function apksimAndroid(options: ApksimAndroidOptions): ApksimAndroidProvider;
