// pcAndroid: an agent-device DeviceProvider (@e2e-dev/mobile `device:`) for the Android emulator on
// another machine (the Windows PC). That machine runs `agent-device proxy` on its loopback only and
// publishes it on the tailnet with `tailscale serve --tcp` (WireGuard carries it; nothing listens
// on the LAN). An SSH tunnel to a loopback URL works too:
//
//   PC   agent-device proxy --port 4310 --daemon-auth-token <token>     (127.0.0.1 only)
//        AGENT_DEVICE_DAEMON_POLICY: devices.allow = [<serial>], capabilities.deny = [device-shutdown]
//        tailscale serve --tcp 4310 tcp://127.0.0.1:4310
//   here BAKE_PC_AGENT_DEVICE_URL=http://<pc>.<tailnet>.ts.net:4310/agent-device
//        (or ssh -N -L 4310:127.0.0.1:4310 <pc> and the loopback default)
//
// The lease names that daemon and the emulator's serial; e2e's mobile engine then drives it as a
// local one. The emulator belongs to the PC: `release` never stops it. Nothing is installed here:
// tests call `device.installApp()`, which uploads the build through the daemon.
//
// Fail closed: no serial, no token, a reserved serial, a daemon URL that is neither loopback nor
// on the tailnet (the proxy speaks plain HTTP; only a tunnel or WireGuard may carry it), another
// agent-device version than the engine's, an incompatible RPC protocol, or more than one worker
// slot: `acquire` throws before any command.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { checkAndroidSerial, createAdb } from './adb.ts';
import { cloudCommand } from './cloud-command.ts';
import { withIosLaunchRetry } from './ios-launch-retry.ts';
import { type CliOutcome, withRelaunchFenceRetry } from './relaunch-fence.ts';
import { simctlScreenshot } from './simctl.ts';

const exec = promisify(execFile);
function execFileAsync(
  binary: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; timeout: number; maxBuffer?: number },
) {
  const command = cloudCommand(binary, args);
  return exec(command.file, command.args, options);
}

export const PC_ANDROID_DEFAULTS = Object.freeze({
  baseUrl: 'http://127.0.0.1:4310/agent-device',
  baseUrlEnv: 'BAKE_PC_AGENT_DEVICE_URL',
  serialEnv: 'BAKE_PC_ANDROID_SERIAL',
  tokenEnv: 'BAKE_PC_AGENT_DEVICE_TOKEN',
});

/** The daemon RPC protocol the pinned agent-device speaks (its /health `rpcProtocolVersion`). */
export const AGENT_DEVICE_RPC_PROTOCOL = 3;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** True for a Tailscale address (100.64.0.0/10, fd7a:115c:a1e0::/48) or a MagicDNS name (*.ts.net). */
export function isTailnetHost(hostname) {
  const h = hostname
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/\.$/, '');
  if (h.endsWith('.ts.net')) return true;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) return Number(v4[1]) === 100 && Number(v4[2]) >= 64 && Number(v4[2]) <= 127;
  return /^fd7a:115c:a1e0:/.test(h);
}

/** Throws unless `url` is http(s) on a loopback host (a tunnel) or a tailnet host. */
export function checkDaemonUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`pcAndroid: baseUrl ${url} is not a URL`);
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`pcAndroid: baseUrl ${url} must be http(s)`);
  if (!LOOPBACK.has(u.hostname) && !isTailnetHost(u.hostname)) {
    throw new Error(
      `pcAndroid: baseUrl ${url} is neither loopback nor on the tailnet; reach the PC through Tailscale (http://<pc>.<tailnet>.ts.net:4310/agent-device) or an SSH tunnel, never over the LAN`,
    );
  }
  return u;
}

/**
 * @param {object} [options]
 * @param {string} [options.serial]     the emulator's serial on the PC (default: env[serialEnv])
 * @param {string} [options.baseUrl]    the PC proxy (default env BAKE_PC_AGENT_DEVICE_URL, else http://127.0.0.1:4310/agent-device)
 * @param {string} [options.serialEnv]  default BAKE_PC_ANDROID_SERIAL
 * @param {string} [options.tokenEnv]   default BAKE_PC_AGENT_DEVICE_TOKEN (the proxy's --daemon-auth-token)
 * @param {boolean} [options.checkVersion]  refuse a proxy of another agent-device version (default true)
 * @param {Function} [options.fetch]    (tests)
 */
export function pcAndroid({
  serial,
  baseUrl = process.env[PC_ANDROID_DEFAULTS.baseUrlEnv] || PC_ANDROID_DEFAULTS.baseUrl,
  serialEnv = PC_ANDROID_DEFAULTS.serialEnv,
  tokenEnv = PC_ANDROID_DEFAULTS.tokenEnv,
  checkVersion = true,
  fetch: fetchFn,
}: any = {}) {
  const base = checkDaemonUrl(baseUrl).href.replace(/\/$/, '');
  return {
    name: 'pc-android',
    async acquire(request) {
      if (request.platform !== 'android') throw new Error(`pcAndroid serves android targets, not ${request.platform}`);
      if (request.slots > 1)
        throw new Error(
          `pcAndroid has one emulator; target ${request.targetName} asks for ${request.slots} workers (set workers: 1)`,
        );
      const id = checkAndroidSerial(serial ?? request.env[serialEnv], `pcAndroid: ${serialEnv}`);
      const token = request.env[tokenEnv];
      if (!token) throw new Error(`pcAndroid: ${tokenEnv} is not set (the PC proxy's --daemon-auth-token)`);
      const health = await probe(base, fetchFn ?? globalThis.fetch, request.signal);
      for (const h of [health, health.upstream].filter(Boolean)) {
        if (typeof h.rpcProtocolVersion === 'number' && h.rpcProtocolVersion !== AGENT_DEVICE_RPC_PROTOCOL) {
          throw new Error(
            `pcAndroid: the PC's agent-device speaks RPC protocol ${h.rpcProtocolVersion}, this one ${AGENT_DEVICE_RPC_PROTOCOL}`,
          );
        }
        if (checkVersion && h.version && request.agentDeviceVersion && h.version !== request.agentDeviceVersion) {
          throw new Error(
            `pcAndroid: the PC runs agent-device ${h.version}, the engine speaks ${request.agentDeviceVersion}: install the same version there`,
          );
        }
      }
      request.log(`pc-android: ${id} through ${base} (agent-device ${health.version ?? 'unknown'})`);
      return { id: `pc-android:${id}`, daemon: { baseUrl: base, authToken: token }, deviceId: id };
    },
    async release(lease, context) {
      context.log(`pc-android: released ${lease.id} (the emulator stays up)`);
    },
  };
}

async function probe(base, fetchFn, signal) {
  let res;
  try {
    res = await fetchFn(`${base}/health`, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    });
  } catch (e) {
    throw new Error(
      `pcAndroid: no answer from ${base}/health (${e.message}); is the tailnet (or SSH tunnel) up and the PC proxy running?`,
    );
  }
  if (!res.ok) throw new Error(`pcAndroid: ${base}/health answered ${res.status}`);
  const body = await res.json();
  if (body?.ok === false) throw new Error(`pcAndroid: ${base}/health reports not ok`);
  return body ?? {};
}

export const AGENT_DEVICE_CLOUD_DEFAULTS = Object.freeze({
  stateDirEnv: 'AGENT_DEVICE_STATE_DIR',
  defaultStateDir: join(homedir(), '.agent-device'),
  iosSessionsEnv: 'E2E_IOS_CLOUD_SESSIONS',
  androidSessionsEnv: 'E2E_ANDROID_CLOUD_SESSIONS',
  vendorEnv: 'E2E_CLOUD_VENDOR',
  iosDeviceEnv: 'E2E_IOS_CLOUD_DEVICE',
  iosOsEnv: 'E2E_IOS_CLOUD_OS',
  androidDeviceEnv: 'E2E_ANDROID_CLOUD_DEVICE',
  androidOsEnv: 'E2E_ANDROID_CLOUD_OS',
});

export function resolveCloudBinary(explicit: string | undefined, env: Record<string, string | undefined>): string {
  const configured = explicit ?? env.AGENT_DEVICE_CLOUD_BIN;
  if (configured && configured !== 'agent-device') return configured;
  const pathVal = env.PATH ?? process.env.PATH ?? '';
  const exe = process.platform === 'win32' ? 'agent-device.cmd' : 'agent-device';
  const candidates: string[] = [];
  for (const dir of pathVal.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, exe);
    if (existsSync(candidate)) candidates.push(candidate);
  }
  // Prefer a global `agent-device` (>= 0.22 with cloud plugins) over a pinned workspace
  // `node_modules/.bin/agent-device` placed ahead on PATH by `pnpm exec`.
  const globalBin = candidates.find((p) => !p.includes(`${join('node_modules', '.bin')}`));
  return globalBin ?? candidates[0] ?? 'agent-device';
}

/**
 * The device a leased session's screenshots are captured from on this machine, without the
 * farm's artifact download, or undefined to capture through agent-device.
 *   iOS      E2E_IOS_DEVICE_SET (the local device set the farm keeps its simulators in), and
 *            E2E_IOS_DEVICE: that one simulator, which must be the session's. Without
 *            E2E_IOS_DEVICE, each session's own simulator when the set on this machine holds it,
 *            so several leased sessions (one per worker) each capture their own.
 *   Android  E2E_ADB_SERVER_SOCKET (the adb server of the machine hosting the leases) and
 *            E2E_ANDROID_SERIAL, which must be the session's device. Without E2E_ANDROID_SERIAL,
 *            each session's own emulator on that adb server, one per worker.
 * Throws when a named device is not the session's.
 */
export function localCaptureDevice(
  platform: string,
  sessionName: string,
  record: { deviceKey?: unknown } | null,
  env: Record<string, string | undefined>,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const prefix = `${platform}:mobile:`;
  const own =
    typeof record?.deviceKey === 'string' && record.deviceKey.startsWith(prefix)
      ? record.deviceKey.slice(prefix.length)
      : undefined;
  const named =
    platform === 'ios'
      ? env.E2E_IOS_DEVICE_SET && env.E2E_IOS_DEVICE
      : env.E2E_ADB_SERVER_SOCKET && env.E2E_ANDROID_SERIAL;
  if (named) {
    if (named !== own) throw new Error(`Session ${sessionName} does not match the capture device ${named}`);
    return named;
  }
  const set = env.E2E_IOS_DEVICE_SET;
  if (platform === 'ios' && set && own && exists(join(set, own, 'device.plist'))) return own;
  if (platform === 'android' && env.E2E_ADB_SERVER_SOCKET && own) return own;
  return undefined;
}

function readJsonSafe(path: string): any {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Locate an active `agent-device connect cloud --session <name>` daemon + lease in `stateDir`.
 * Returns `{ stateDir, lease }` when a committed cloud connection and live rental exist.
 */
export function findAgentDeviceCloudSession(
  sessionName: string,
  rootStateDir = process.env[AGENT_DEVICE_CLOUD_DEFAULTS.stateDirEnv] || AGENT_DEVICE_CLOUD_DEFAULTS.defaultStateDir,
): {
  stateDir: string;
  lease: { leaseId: string; tenantId?: string; runId?: string; backend: string; leaseProvider?: string };
  deadlineAt?: string;
} | null {
  const remoteRecord = readJsonSafe(join(rootStateDir, 'remote-connections', `${sessionName}.json`));
  const deadlineAt: string | undefined = remoteRecord?.cloudSession?.deadlineAt;
  if (deadlineAt && Date.parse(deadlineAt) <= Date.now()) {
    return null;
  }
  const cloudDir = join(rootStateDir, 'cloud-connections');
  if (existsSync(cloudDir)) {
    let dirs: string[] = [];
    try {
      dirs = readdirSync(cloudDir);
    } catch {
      dirs = [];
    }
    for (const entry of dirs) {
      const connDir = join(cloudDir, entry);
      const rec = readJsonSafe(join(connDir, 'record.json'));
      if (!rec || rec.session !== sessionName) continue;
      // DeviceRouter proxy sessions have an attachment instead of a local daemon directory.
      if (rec.hostedLeaseId && rec.phase === 'committed' && Date.parse(rec.deadlineAt) > Date.now()) {
        const attachment = readJsonSafe(join(connDir, 'attachment.json'));
        if (attachment?.kind === 'agent-device-daemon' && attachment.leasing === 'proxy-front') {
          return {
            stateDir: connDir,
            lease: { leaseId: rec.hostedLeaseId, backend: attachment.leasing },
            deadlineAt: rec.deadlineAt,
          };
        }
      }
      let subdirs: string[] = [];
      try {
        subdirs = readdirSync(connDir).filter((d) => d.startsWith('daemon-'));
      } catch {
        continue;
      }
      for (const d of subdirs) {
        const daemonDir = join(connDir, d);
        const daemon = readJsonSafe(join(daemonDir, 'daemon.json'));
        const rentals = readJsonSafe(join(daemonDir, 'provider-rentals.json'));
        const lease = Array.isArray(rentals?.rentals) ? rentals.rentals[0]?.lease : null;
        if (daemon?.stateDir && lease?.leaseId && lease?.tenantId && lease?.runId && lease?.backend) {
          return { stateDir: daemon.stateDir, lease, ...(deadlineAt ? { deadlineAt } : {}) };
        }
      }
    }
  }
  if (
    remoteRecord &&
    remoteRecord.session === sessionName &&
    (remoteRecord.leaseId || remoteRecord.cloudSession?.id) &&
    remoteRecord.tenant &&
    remoteRecord.runId &&
    remoteRecord.leaseBackend
  ) {
    return {
      stateDir: join(rootStateDir, 'remote-connections'),
      lease: {
        leaseId: remoteRecord.leaseId ?? remoteRecord.cloudSession.id,
        tenantId: remoteRecord.tenant,
        runId: remoteRecord.runId,
        backend: remoteRecord.leaseBackend,
        leaseProvider: remoteRecord.leaseProvider ?? remoteRecord.cloudSession?.vendor,
      },
      ...(deadlineAt ? { deadlineAt } : {}),
    };
  }
  return null;
}

function camelToKebab(key: string): string {
  return key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

export function buildCliArgs(
  command: string,
  positionals: readonly unknown[],
  flags: Record<string, unknown> | undefined,
  sessionName: string,
): string[] {
  const normalizedCommand = command.replace(/_/g, '-');
  const args: string[] = [normalizedCommand];
  const nonNullPositionals: string[] = [];
  for (const p of positionals) {
    if (p !== undefined && p !== null) {
      const value = String(p);
      nonNullPositionals.push(value);
      args.push(value);
    }
  }
  // `agent-device longpress` accepts duration only as a trailing positional argument
  // (`longpress <x y|@ref|selector> [durationMs]`) and rejects `--duration-ms`.
  if (
    normalizedCommand === 'longpress' &&
    flags?.durationMs !== undefined &&
    flags.durationMs !== null &&
    flags.durationMs !== false
  ) {
    const isCoordPair =
      nonNullPositionals.length === 2 &&
      /^-?\d+(\.\d+)?$/.test(nonNullPositionals[0]) &&
      /^-?\d+(\.\d+)?$/.test(nonNullPositionals[1]);
    const hasPositionalDuration =
      nonNullPositionals.length >= 3 ||
      (nonNullPositionals.length === 2 && !isCoordPair && /^\d+(\.\d+)?$/.test(nonNullPositionals[1]));
    if (!hasPositionalDuration) {
      args.push(String(flags.durationMs));
    }
  }
  const skipFlags = new Set([
    'session',
    'json',
    'platform',
    'device',
    'udid',
    'serial',
    'target',
    'pick',
    'daemonBaseUrl',
    'daemonAuthToken',
    'stateDir',
    'tenant',
    'runId',
    'leaseId',
    'leaseBackend',
    'leaseProvider',
  ]);
  for (const [k, v] of Object.entries(flags ?? {})) {
    if (skipFlags.has(k) || v === undefined || v === null || v === false) continue;
    if (normalizedCommand === 'longpress' && k === 'durationMs') continue;
    if (command === 'snapshot' && (k === 'snapshotInteractiveOnly' || k === 'interactiveOnly')) {
      if (v) args.push('-i');
      continue;
    }
    if (command === 'snapshot' && (k === 'snapshotCompact' || k === 'compact')) {
      if (v) args.push('-c');
      continue;
    }
    if (command === 'snapshot' && k === 'snapshotDepth') {
      args.push('-d', String(v));
      continue;
    }
    if (command === 'snapshot' && k === 'snapshotScope') {
      args.push('-s', String(v));
      continue;
    }
    if (command === 'snapshot' && k === 'snapshotRaw') {
      if (v) args.push('--raw');
      continue;
    }
    if (k === 'settleQuietMs') {
      args.push('--settle-quiet', String(v));
      continue;
    }
    if (k === 'appsFilter') {
      if (v === 'all' || v === 'user-installed') args.push(`--${v}`);
      continue;
    }
    if (k === 'launchArgs' && Array.isArray(v)) {
      const safeArg = /^[A-Za-z0-9_@%+=:,./-]+$/;
      for (let i = 0; i < v.length; i += 1) {
        const item = v[i];
        if (item === undefined || item === null) continue;
        const s = String(item);
        // `agent-device >= 0.22` validates each `--launch-args` token as a plain word
        // (`[A-Za-z0-9_@%+=:,./-]+`), rejecting iOS NSUserDefaults array literals like `-AppleLanguages (en)`.
        if (s === '-AppleLanguages' && i + 1 < v.length && !safeArg.test(String(v[i + 1]))) {
          i += 1;
          continue;
        }
        if (!safeArg.test(s)) continue;
        args.push(`--launch-args=${s}`);
      }
      continue;
    }
    const flag = `--${camelToKebab(k)}`;
    if (v === true) {
      args.push(flag);
    } else if (Array.isArray(v)) {
      for (const item of v) {
        if (item !== undefined && item !== null) args.push(flag, String(item));
      }
    } else {
      args.push(flag, String(v));
    }
  }
  args.push('--session', sessionName, '--json');
  return args;
}

/**
 * The CLI commands that put a leased device in the state the specs assume before any app opens.
 * An iOS simulator in the farm keeps whatever language it was last given (a Korean one shows a
 * Korean software keyboard, so a key labelled "e" or "return" is not there); every session gets the
 * en_US language and region, which also sets the default keyboard. Apps opened afterwards read it.
 */
export function sessionSetupCommands(platform: string, sessionName: string): string[][] {
  if (platform !== 'ios') return [];
  return [['settings', 'locale', 'en_US', '--session', sessionName, '--json']];
}

/**
 * The CLI arguments for one daemon request the bridge receives. The mobile engine sends gestures and
 * swipes as structured input; the CLI takes their kind and points positionally.
 */
export function bridgeCliArgs(
  request: { command: string; positionals?: readonly unknown[]; input?: any; flags?: Record<string, unknown> },
  sessionName: string,
): string[] {
  const { command, input, flags } = request;
  const positionals = request.positionals ?? [];
  if (command === 'gesture' && input?.kind === 'swipe' && input.preset) {
    return buildCliArgs(command, ['swipe', input.preset], {}, sessionName);
  }
  if (command === 'gesture' && input?.kind === 'pan' && input.origin && input.delta) {
    const { origin, delta } = input;
    return buildCliArgs(command, ['pan', origin.x, origin.y, delta.x, delta.y, input.durationMs], {}, sessionName);
  }
  if (command === 'swipe' && positionals.length === 0 && input?.from && input?.to) {
    const { from, to, count, pauseMs, pattern } = input;
    return buildCliArgs(command, [from.x, from.y, to.x, to.y], { ...flags, count, pauseMs, pattern }, sessionName);
  }
  return buildCliArgs(command, positionals, flags, sessionName);
}

/** One agent-device CLI command, as the result its daemon would answer. */
async function runCli(binary: string, cliArgs: string[], env: Record<string, string | undefined>): Promise<CliOutcome> {
  try {
    const { stdout } = await execFileAsync(binary, cliArgs, {
      env,
      timeout: 180_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout.trim());
    return parsed && typeof parsed === 'object' && 'success' in parsed
      ? parsed.success
        ? { ok: true, data: parsed.data ?? {} }
        : { ok: false, error: parsed.error ?? { code: 'COMMAND_FAILED', message: 'command failed' } }
      : { ok: true, data: parsed };
  } catch (err: any) {
    let parsedErr: any = null;
    const rawOut = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim();
    // --json prints one document, on one line or pretty-printed: the whole stdout first, then lines.
    for (const line of [String(err?.stdout ?? '').trim(), ...rawOut.split('\n').reverse()]) {
      try {
        const j = JSON.parse(line);
        if (j && typeof j === 'object') {
          parsedErr = j.error ?? j;
          break;
        }
      } catch {
        /* ignore */
      }
    }
    return { ok: false, error: parsedErr ?? { code: 'COMMAND_FAILED', message: String(err?.message ?? err) } };
  }
}

async function startCloudRpcBridge({
  binary,
  sessionName,
  platform,
  env,
  captureDevice,
  agentDeviceVersion,
  attached = false,
}: {
  binary: string;
  sessionName: string;
  platform: string;
  env: Record<string, string | undefined>;
  captureDevice?: string;
  agentDeviceVersion: string;
  attached?: boolean;
}): Promise<{ baseUrl: string; authToken: string; close: () => Promise<void> }> {
  const authToken = randomBytes(24).toString('hex');
  const server: Server = createServer(async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && urlPath.endsWith('/health')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'agent-device-proxy',
          version: agentDeviceVersion,
          rpcProtocolVersion: AGENT_DEVICE_RPC_PROTOCOL,
          capabilities: ['checked-rpc'],
        }),
      );
      return;
    }
    const auth = req.headers.authorization ?? '';
    const tokenHeader = String(req.headers['x-agent-device-token'] ?? '');
    if (auth !== `Bearer ${authToken}` && tokenHeader !== authToken) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (req.method !== 'POST' || !(urlPath.endsWith('/rpc') || urlPath.endsWith('/rpc/checked'))) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    let rpc: any;
    try {
      rpc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }
    const id = rpc?.id ?? null;
    const method = String(rpc?.method ?? '');
    if (method.startsWith('agent_device.lease.')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { ok: true, data: { session: sessionName } } }));
      return;
    }
    const params = rpc?.params ?? {};
    const cmd = String(params.command ?? '');
    if (!cmd) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Missing command' } }));
      return;
    }
    if (cmd === 'boot' || cmd === 'prepare') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: { ok: true, data: { booted: true, prepared: true, session: sessionName } },
        }),
      );
      return;
    }
    const positionals = Array.isArray(params.positionals) ? params.positionals : [];
    if (attached && cmd === 'close' && positionals.length === 0) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: { ok: true, data: { closed: true, session: sessionName } },
        }),
      );
      return;
    }
    const cliArgs = bridgeCliArgs({ command: cmd, positionals, input: params.input, flags: params.flags }, sessionName);
    // The helper IME accepts text without displaying a keyboard or producing viewport insets.
    if (platform === 'android' && cmd === 'open' && !params.flags?.testIme) cliArgs.push('--no-test-ime');
    try {
      // A local farm lease can capture at device resolution without a proxy
      // artifact download. Leave any requested screenshot processing to the CLI.
      if (captureDevice && cmd === 'screenshot' && positionals.length === 1 && cliArgs.length === 5) {
        const path = positionals[0];
        if (platform === 'ios') {
          simctlScreenshot(captureDevice, path);
        } else {
          const adb = createAdb({ serial: captureDevice, server: env.E2E_ADB_SERVER_SOCKET });
          writeFileSync(path, await adb.screencap());
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { ok: true, data: { path } } }));
        return;
      }
      const log = (line: string) => console.error(`agentDeviceCloud[${sessionName}]: ${line}`);
      const request = { platform, command: cmd, flags: params.flags };
      const result = await withIosLaunchRetry(
        request,
        () => withRelaunchFenceRetry(request, () => runCli(binary, cliArgs, env), { log }),
        { log },
      );
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    } catch (err: any) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: { ok: false, error: { code: 'COMMAND_FAILED', message: String(err?.message ?? err) } },
        }),
      );
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}/agent-device`,
    authToken,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * `agentDeviceCloud`: an `@e2e-dev/mobile` `DeviceProvider` backed by `agent-device connect cloud`.
 *
 * Two modes:
 * 1. **Attach to existing cloud session(s)** (`sessions: ['demo']`, or `E2E_IOS_CLOUD_SESSIONS=demo` /
 *    `E2E_ANDROID_CLOUD_SESSIONS=demo-android`): maps worker slot `n` to `sessions[n]` without
 *    allocating a new cloud VM and leaves the user's session running on `release`.
 * 2. **Dynamic parallel allocation** (`sessions` omitted): runs `agent-device connect cloud` once per
 *    worker slot (all slots acquire in parallel), and calls `agent-device disconnect` on `release`.
 *
 * Bridges `@e2e-dev/mobile`'s HTTP daemon protocol to the installed `agent-device` CLI so cloud
 * connections managed by `agent-device >= 0.22` work seamlessly with pinned `@e2e-dev/mobile` clients.
 */
export function agentDeviceCloud({
  sessions,
  overflow = false,
  appPath,
  bundleId,
  vendor,
  device,
  os,
  stateDir,
  binary,
  maxMinutes,
  maxUsd,
}: any = {}) {
  const existingSessions: string[] = Array.isArray(sessions)
    ? sessions.map((s) => String(s).trim()).filter(Boolean)
    : typeof sessions === 'string'
      ? sessions
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const bridges = new Map<string, () => Promise<void>>();

  return {
    name: 'agent-device-cloud',
    async acquire(request: any) {
      const rootDir =
        stateDir ??
        request.env?.[AGENT_DEVICE_CLOUD_DEFAULTS.stateDirEnv] ??
        AGENT_DEVICE_CLOUD_DEFAULTS.defaultStateDir;
      const runEnv = { ...process.env, ...request.env };
      const cliBinary = resolveCloudBinary(binary, runEnv);
      const attached = request.slot < existingSessions.length;
      if (existingSessions.length > 0 && !attached && !overflow) {
        throw new Error(
          `agentDeviceCloud: target ${request.targetName} requested slot ${request.slot + 1}/${request.slots}, ` +
            `but only ${existingSessions.length} cloud session(s) were provided (${existingSessions.join(', ')})`,
        );
      }

      const sessionName = attached
        ? existingSessions[request.slot]
        : `e2e-${request.platform}-${request.runId.slice(0, 8)}-${request.slot}`;

      if (!attached) {
        const args = ['connect', 'cloud', '--session', sessionName, '--platform', request.platform];
        const chosenVendor = vendor ?? request.env?.[AGENT_DEVICE_CLOUD_DEFAULTS.vendorEnv];
        const chosenDevice =
          device ??
          request.env?.[
            request.platform === 'ios'
              ? AGENT_DEVICE_CLOUD_DEFAULTS.iosDeviceEnv
              : AGENT_DEVICE_CLOUD_DEFAULTS.androidDeviceEnv
          ];
        const chosenOs =
          os ??
          request.env?.[
            request.platform === 'ios' ? AGENT_DEVICE_CLOUD_DEFAULTS.iosOsEnv : AGENT_DEVICE_CLOUD_DEFAULTS.androidOsEnv
          ];
        if (chosenVendor) args.push('--vendor', chosenVendor);
        if (chosenDevice) args.push('--device', chosenDevice);
        if (chosenOs) args.push('--os', chosenOs);
        if (maxMinutes) args.push('--max-minutes', String(maxMinutes));
        if (maxUsd) args.push('--max-usd', String(maxUsd));
        request.log(`agent-device-cloud: booking ${sessionName} (${request.platform})`);
        await execFileAsync(cliBinary, args, { env: runEnv, timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });
      }

      let found = findAgentDeviceCloudSession(sessionName, rootDir);
      if (!found && attached) {
        request.log(`agent-device-cloud: refreshing existing session "${sessionName}"`);
        await execFileAsync(cliBinary, ['apps', '--session', sessionName], {
          env: runEnv,
          timeout: 60_000,
          maxBuffer: 8 * 1024 * 1024,
        }).catch(() => {});
        found = findAgentDeviceCloudSession(sessionName, rootDir);
      }
      if (!found) {
        const remoteRecord = readJsonSafe(join(rootDir, 'remote-connections', `${sessionName}.json`));
        const deadlineAt = remoteRecord?.cloudSession?.deadlineAt;
        const expired =
          deadlineAt && Date.parse(deadlineAt) <= Date.now()
            ? ` (expired at ${deadlineAt}; run "agent-device disconnect --session ${sessionName}" and reconnect)`
            : '';
        throw new Error(
          `agentDeviceCloud: could not locate active cloud session "${sessionName}" under ${rootDir}/cloud-connections${expired}`,
        );
      }

      const captureDevice = attached
        ? localCaptureDevice(
            request.platform,
            sessionName,
            readJsonSafe(join(rootDir, 'remote-connections', `${sessionName}.json`)),
            runEnv,
          )
        : undefined;

      if (appPath && existsSync(appPath)) {
        let alreadyInstalled = false;
        if (attached && bundleId) {
          try {
            const { stdout } = await execFileAsync(cliBinary, ['apps', '--session', sessionName, '--json'], {
              env: runEnv,
              timeout: 60_000,
              maxBuffer: 8 * 1024 * 1024,
            });
            alreadyInstalled = stdout.includes(bundleId);
          } catch {
            alreadyInstalled = false;
          }
        }
        if (!alreadyInstalled) {
          const installArgs = ['install'];
          if (bundleId) installArgs.push(bundleId);
          installArgs.push(appPath, '--session', sessionName, '--json');
          request.log(`agent-device-cloud: installing ${appPath} into "${sessionName}"`);
          await execFileAsync(cliBinary, installArgs, {
            env: runEnv,
            timeout: 300_000,
            maxBuffer: 16 * 1024 * 1024,
          });
        }
      }

      for (const args of sessionSetupCommands(request.platform, sessionName)) {
        await execFileAsync(cliBinary, args, { env: runEnv, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
      }

      const bridge = await startCloudRpcBridge({
        binary: cliBinary,
        sessionName,
        platform: request.platform,
        env: runEnv,
        captureDevice,
        agentDeviceVersion: request.agentDeviceVersion || '0.22.4',
        attached,
      });
      const leaseId = `${attached ? 'attached' : 'leased'}:${sessionName}`;
      bridges.set(leaseId, bridge.close);

      request.log(
        `agent-device-cloud: slot ${request.slot + 1}/${request.slots} -> session "${sessionName}" (${found.lease.leaseProvider ?? 'cloud'}:${found.lease.backend}) via ${bridge.baseUrl}`,
      );
      return {
        id: leaseId,
        daemon: { baseUrl: bridge.baseUrl, authToken: bridge.authToken },
        _sessionName: sessionName,
        _attached: attached,
        _binary: cliBinary,
      };
    },
    async release(lease: any, context: any) {
      const closeBridge = bridges.get(lease?.id);
      if (closeBridge) {
        bridges.delete(lease.id);
        await closeBridge();
      }
      if (lease?._attached) {
        context.log(`agent-device-cloud: kept pre-existing session "${lease._sessionName}" running`);
        return;
      }
      const sessionName = lease?._sessionName ?? String(lease?.id ?? '').replace(/^(attached|leased):/, '');
      if (!sessionName) return;
      const runEnv = { ...process.env, ...context.env };
      try {
        await execFileAsync(
          lease?._binary ?? resolveCloudBinary(binary, runEnv),
          ['disconnect', '--session', sessionName],
          {
            env: runEnv,
            timeout: Math.min(context.timeoutMs ?? 30_000, 30_000),
          },
        );
        context.log(`agent-device-cloud: disconnected ${sessionName}`);
      } catch (err: any) {
        context.log(`agent-device-cloud: disconnect ${sessionName} warning: ${err?.message ?? err}`);
      }
    },
  };
}
