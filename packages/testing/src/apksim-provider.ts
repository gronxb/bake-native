// apksimAndroid: an `@e2e-dev/mobile` DeviceProvider that drives local `apksim:<instance>`
// simulators through `agent-device >= 0.22.8` with `--platform android --serial apksim:<instance>`.
// `@e2e-dev/mobile` passes device strings as `--device`, which `agent-device boot` rejects for
// `apksim:` serials; routing through the CLI RPC bridge supplies `--serial` directly and enables
// parallel multi-worker pools (`apksim:worker-1,apksim:worker-2`).
import { existsSync } from 'node:fs';
import { execCliAsync, startCliRpcBridge } from './cli-rpc-bridge.ts';

const APKSIM_PREFIX = 'apksim:';

/** True when a serial names a local Android CLI `apksim` instance (`apksim:<name>`). */
export function isApksimSerial(serial: string): boolean {
  const trimmed = String(serial ?? '').trim();
  return trimmed.startsWith(APKSIM_PREFIX) && trimmed.length > APKSIM_PREFIX.length;
}

/** True when every device in a single serial or pool is an `apksim:<name>` instance. */
export function isApksimDevicePool(device: string | readonly string[] | undefined): boolean {
  if (!device) return false;
  const list = Array.isArray(device) ? device : [device];
  return list.length > 0 && list.every((entry) => isApksimSerial(entry));
}

export function normalizeApksimSerials(serials: string | readonly string[]): string[] {
  const list = Array.isArray(serials)
    ? serials.map((s) => String(s).trim()).filter(Boolean)
    : String(serials)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  if (list.length === 0) {
    throw new Error('apksimAndroid: at least one apksim:<instance> serial is required');
  }
  for (const serial of list) {
    if (!isApksimSerial(serial)) {
      throw new Error(`apksimAndroid: expected apksim:<instance> serial, got ${JSON.stringify(serial)}`);
    }
  }
  return list;
}

export interface ApksimAndroidOptions {
  serials: string | readonly string[];
  appPath?: string;
  bundleId?: string;
  binary?: string;
}

export function createApksimAndroidProvider(
  { serials, appPath, bundleId, binary }: ApksimAndroidOptions,
  deps: {
    rpcProtocolVersion: number;
    resolveBinary: (explicit: string | undefined, env: Record<string, string | undefined>) => string;
    formatCliArgs: (
      request: { command: string; positionals?: readonly unknown[]; input?: any; flags?: Record<string, unknown> },
      sessionName: string,
    ) => string[];
  },
) {
  const checkedSerials = normalizeApksimSerials(serials);
  const bridges = new Map<string, () => Promise<void>>();

  return {
    name: 'apksim-android' as const,
    async acquire(request: any) {
      if (request.platform !== 'android') {
        throw new Error(`apksimAndroid serves android targets, not ${request.platform}`);
      }
      if (request.slot >= checkedSerials.length) {
        throw new Error(
          `apksimAndroid: target ${request.targetName} requested slot ${request.slot + 1}/${request.slots}, ` +
            `but only ${checkedSerials.length} apksim serial(s) were provided (${checkedSerials.join(', ')})`,
        );
      }
      const serial = checkedSerials[request.slot];
      const runEnv = { ...process.env, ...request.env, ANDROID_CLI_APKSIM: '1' };
      const cliBinary = deps.resolveBinary(binary, runEnv);
      const sessionName = `e2e-apksim-${String(request.runId ?? 'run').slice(0, 8)}-${request.slot}`;

      if (appPath && existsSync(appPath)) {
        const installArgs = ['install'];
        if (bundleId) installArgs.push(bundleId);
        installArgs.push(appPath, '--platform', 'android', '--serial', serial, '--json');
        request.log(`apksim-android: installing ${appPath} into ${serial}`);
        await execCliAsync(cliBinary, installArgs, {
          env: runEnv,
          timeout: 120_000,
          maxBuffer: 16 * 1024 * 1024,
        });
      }

      const bridge = await startCliRpcBridge({
        binary: cliBinary,
        sessionName,
        platform: 'android',
        env: runEnv,
        agentDeviceVersion: request.agentDeviceVersion || '0.22.8',
        rpcProtocolVersion: deps.rpcProtocolVersion,
        attached: false,
        extraOpenArgs: ['--platform', 'android', '--serial', serial],
        noTestIme: false,
        logPrefix: 'apksimAndroid',
        formatCliArgs: deps.formatCliArgs,
      });
      const leaseId = `apksim:${serial}:${sessionName}`;
      bridges.set(leaseId, bridge.close);
      request.log(`apksim-android: slot ${request.slot + 1}/${request.slots} -> ${serial} (${sessionName})`);
      return {
        id: leaseId,
        daemon: { baseUrl: bridge.baseUrl, authToken: bridge.authToken },
        _sessionName: sessionName,
        _binary: cliBinary,
      };
    },
    async release(lease: any, context: any) {
      const closeBridge = bridges.get(lease?.id);
      if (closeBridge) {
        bridges.delete(lease.id);
        await closeBridge();
      }
      const sessionName = lease?._sessionName;
      if (!sessionName) return;
      const runEnv = { ...process.env, ...context.env, ANDROID_CLI_APKSIM: '1' };
      try {
        await execCliAsync(lease?._binary ?? deps.resolveBinary(binary, runEnv), ['close', '--session', sessionName], {
          env: runEnv,
          timeout: Math.min(context.timeoutMs ?? 30_000, 30_000),
        });
      } catch {
        /* best-effort session cleanup */
      }
    },
  };
}
