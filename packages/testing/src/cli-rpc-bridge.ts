// Local JSON-RPC HTTP bridge from `@e2e-dev/mobile`'s daemon protocol to the installed
// `agent-device` CLI. Used by both `agentDeviceCloud` and `apksimAndroid`.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { promisify } from 'node:util';
import { createAdb } from './adb.ts';
import { cloudCommand } from './cloud-command.ts';
import { withIosLaunchRetry } from './ios-launch-retry.ts';
import { type CliOutcome, withRelaunchFenceRetry } from './relaunch-fence.ts';
import { simctlScreenshot } from './simctl.ts';

const exec = promisify(execFile);

export function execCliAsync(
  binary: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; timeout: number; maxBuffer?: number },
) {
  const command = cloudCommand(binary, args);
  return exec(command.file, command.args, options);
}

/** One agent-device CLI command, as the result its daemon would answer. */
export async function runCli(
  binary: string,
  cliArgs: string[],
  env: Record<string, string | undefined>,
): Promise<CliOutcome> {
  try {
    const { stdout } = await execCliAsync(binary, cliArgs, {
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

export interface CliRpcBridgeOptions {
  binary: string;
  sessionName: string;
  platform: string;
  env: Record<string, string | undefined>;
  captureDevice?: string;
  agentDeviceVersion: string;
  rpcProtocolVersion: number;
  attached?: boolean;
  extraOpenArgs?: readonly string[];
  noTestIme?: boolean;
  logPrefix?: string;
  formatCliArgs: (
    request: { command: string; positionals?: readonly unknown[]; input?: any; flags?: Record<string, unknown> },
    sessionName: string,
  ) => string[];
}

export async function startCliRpcBridge({
  binary,
  sessionName,
  platform,
  env,
  captureDevice,
  agentDeviceVersion,
  rpcProtocolVersion,
  attached = false,
  extraOpenArgs = [],
  noTestIme = true,
  logPrefix = 'agentDeviceCloud',
  formatCliArgs,
}: CliRpcBridgeOptions): Promise<{ baseUrl: string; authToken: string; close: () => Promise<void> }> {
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
          rpcProtocolVersion,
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
    const cliArgs = formatCliArgs({ command: cmd, positionals, input: params.input, flags: params.flags }, sessionName);
    if (cmd === 'open' && extraOpenArgs.length > 0) cliArgs.push(...extraOpenArgs);
    // The helper IME accepts text without displaying a keyboard or producing viewport insets.
    if (noTestIme && platform === 'android' && cmd === 'open' && !params.flags?.testIme) cliArgs.push('--no-test-ime');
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
      const log = (line: string) => console.error(`${logPrefix}[${sessionName}]: ${line}`);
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
