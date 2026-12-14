// Loopback DevTools CDP session discovery (`.bake/devtools.json`).
// Lets `bake cdp` (and AI agents) find a running `bake dev` CDP server automatically
// even when port 8097 fell back to an ephemeral port.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface DevToolsDiscoveryRecord {
  pid: number;
  host: string;
  port: number;
  baseUrl: string;
  root: string;
  startedAt: number;
}

export const DEVTOOLS_DISCOVERY_REL = join('.bake', 'devtools.json');

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';
  }
}

export function writeDevToolsDiscovery(record: DevToolsDiscoveryRecord): string | null {
  try {
    const file = join(record.root, DEVTOOLS_DISCOVERY_REL);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n', 'utf8');
    return file;
  } catch {
    return null;
  }
}

export function removeDevToolsDiscovery(root: string, expectedPid: number, expectedPort: number): void {
  try {
    const file = join(root, DEVTOOLS_DISCOVERY_REL);
    if (!existsSync(file)) return;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<DevToolsDiscoveryRecord>;
    if (raw.pid === expectedPid && raw.port === expectedPort) {
      rmSync(file, { force: true });
    }
  } catch {}
}

/** Search `startDir` and its ancestors for a live `.bake/devtools.json` record. */
export function findLiveDevToolsDiscovery(
  startDir: string,
  aliveCheck: (pid: number) => boolean = isProcessAlive,
): DevToolsDiscoveryRecord | null {
  let cur = resolve(startDir);
  while (true) {
    const candidate = join(cur, DEVTOOLS_DISCOVERY_REL);
    if (existsSync(candidate)) {
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Partial<DevToolsDiscoveryRecord>;
        if (
          typeof parsed.pid === 'number' &&
          typeof parsed.port === 'number' &&
          typeof parsed.baseUrl === 'string' &&
          parsed.baseUrl.startsWith('http://') &&
          aliveCheck(parsed.pid)
        ) {
          return parsed as DevToolsDiscoveryRecord;
        }
      } catch {}
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export function isAllowedLocalHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

/**
 * Resolve the DevTools CDP server base URL using precedence:
 *   1. explicit `--url`
 *   2. explicit `--port`
 *   3. `BAKE_DEVTOOLS_URL` or `BAKE_DEVTOOLS_PORT` env var
 *   4. live `.bake/devtools.json` in `root` or an ancestor directory
 *   5. default `http://127.0.0.1:8097`
 */
export function resolveDevToolsBaseUrl(options: {
  url?: string;
  port?: number;
  root?: string;
  env?: Record<string, string | undefined>;
  aliveCheck?: (pid: number) => boolean;
} = {}): { baseUrl: string; source: 'flag' | 'env' | 'discovery' | 'default' } {
  const env = options.env ?? process.env;
  if (options.url) {
    const trimmed = options.url.replace(/\/+$/, '');
    if (!isAllowedLocalHttpUrl(trimmed)) {
      throw new Error(`bake cdp: --url must be a loopback http(s) URL (got ${options.url})`);
    }
    return { baseUrl: trimmed, source: 'flag' };
  }
  if (options.port !== undefined) {
    if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
      throw new Error(`bake cdp: --port must be an integer between 1 and 65535 (got ${options.port})`);
    }
    return { baseUrl: `http://127.0.0.1:${options.port}`, source: 'flag' };
  }
  if (env.BAKE_DEVTOOLS_URL) {
    const trimmed = env.BAKE_DEVTOOLS_URL.replace(/\/+$/, '');
    if (!isAllowedLocalHttpUrl(trimmed)) {
      throw new Error(`bake cdp: BAKE_DEVTOOLS_URL must be a loopback http(s) URL (got ${env.BAKE_DEVTOOLS_URL})`);
    }
    return { baseUrl: trimmed, source: 'env' };
  }
  if (env.BAKE_DEVTOOLS_PORT) {
    const p = Number(env.BAKE_DEVTOOLS_PORT);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      throw new Error(`bake cdp: invalid BAKE_DEVTOOLS_PORT (${env.BAKE_DEVTOOLS_PORT})`);
    }
    return { baseUrl: `http://127.0.0.1:${p}`, source: 'env' };
  }
  const discovered = findLiveDevToolsDiscovery(options.root ?? process.cwd(), options.aliveCheck);
  if (discovered) {
    return { baseUrl: discovered.baseUrl.replace(/\/+$/, ''), source: 'discovery' };
  }
  return { baseUrl: 'http://127.0.0.1:8097', source: 'default' };
}
