import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildRnBeforePrelude, buildRnEntryScript } from './probe-script.ts';
import type { RnBaselineDump, RuntimeSnapshot } from './types.ts';

export interface ProbeRnOptions {
  /** Path to a React Native project containing `node_modules/react-native` and `metro`. */
  rnRoot: string;
  /** Either a `.app` path or an installed iOS simulator bundle identifier to clone cleanly. */
  rnApp: string;
  /** Booted iOS simulator UDID (auto-detected if omitted). */
  simUdid?: string;
  /** Registered root component name inside the host `.app` (auto-detected from Info.plist CFBundleName if omitted). */
  appName?: string;
  /** Timeout in milliseconds waiting for the probe HTTP POST (default 20000). */
  timeoutMs?: number;
}

const TEMP_PROBE_BUNDLE_ID = 'org.reactjs.native.example.BakeGlobalsAuditProbe';

function detectBootedSimUdid(): string {
  const raw = execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '--json'], { encoding: 'utf8' });
  const parsed = JSON.parse(raw) as { devices: Record<string, Array<{ udid: string; state: string }>> };
  for (const list of Object.values(parsed.devices)) {
    const booted = list.find((d) => d.state === 'Booted');
    if (booted) return booted.udid;
  }
  throw new Error('No booted iOS simulator found. Boot a simulator or pass --sim-udid <udid>.');
}

function resolveRnAppPath(udid: string, rnApp: string): string {
  if (existsSync(rnApp) && rnApp.endsWith('.app')) return resolve(rnApp);
  try {
    return execFileSync('xcrun', ['simctl', 'get_app_container', udid, rnApp, 'app'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error(
      `Could not resolve --rn-app "${rnApp}" as a .app path or installed simulator bundle ID on ${udid}.`,
    );
  }
}

function readPlistValue(plistPath: string, key: string): string | null {
  try {
    return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plistPath], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function resolveSetupEntry(rnRoot: string): string {
  const setupEnv = join(rnRoot, 'node_modules/react-native/src/setup-env.js');
  if (existsSync(setupEnv)) return 'react-native/setup-env';
  return 'react-native/Libraries/Core/InitializeCore';
}

function readRnVersion(rnRoot: string): string | null {
  const pkgPath = join(rnRoot, 'node_modules/react-native/package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    return (JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

async function bundleWithMetro(opts: {
  rnRoot: string;
  workDir: string;
  entryPath: string;
  outBundlePath: string;
}): Promise<void> {
  const rnReal = realpathSync(opts.rnRoot);
  const workReal = realpathSync(opts.workDir);
  const req = createRequire(join(rnReal, 'package.json'));
  const Metro = req('metro');
  const { loadConfig, mergeConfig } = req('metro-config');
  const getPolyfills = req('@react-native/js-polyfills');

  let base: Record<string, unknown>;
  try {
    const expoMetro = req('expo/metro-config');
    base = expoMetro.getDefaultConfig(rnReal);
  } catch {
    try {
      const rnMetro = req('@react-native/metro-config');
      base = rnMetro.getDefaultConfig(rnReal);
    } catch {
      base = await loadConfig({ cwd: rnReal });
    }
  }

  const config = mergeConfig(base, {
    projectRoot: workReal,
    watchFolders: [workReal, rnReal],
    resolver: {
      nodeModulesPaths: [join(rnReal, 'node_modules')],
    },
    serializer: {
      getPolyfills: () => getPolyfills(),
    },
  });

  await Metro.runBuild(config, {
    entry: realpathSync(opts.entryPath),
    platform: 'ios',
    dev: false,
    minify: false,
    out: opts.outBundlePath,
  });
}

/**
 * Clones an iOS Simulator React Native `.app` into a temporary bundle ID, injects a clean
 * pure-RN Metro bundle (no Expo polyfills) that captures `globalThis` before JS, after `setup-env`,
 * and after mount, receives the JSON over an ephemeral localhost port, and uninstalls the clone.
 */
export async function probeRnRuntime(opts: ProbeRnOptions): Promise<RnBaselineDump> {
  const udid = opts.simUdid ?? detectBootedSimUdid();
  const srcApp = resolveRnAppPath(udid, opts.rnApp);
  const rnRoot = resolve(opts.rnRoot);
  const rnVersion = readRnVersion(rnRoot);
  const setupEntry = resolveSetupEntry(rnRoot);
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const workDir = mkdtempSync(join(tmpdir(), 'rn-globals-audit-'));

  let installed = false;
  const server = createServer();

  try {
    const port = await new Promise<number>((res, rej) => {
      server.once('error', rej);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') rej(new Error('Failed to bind ephemeral localhost port'));
        else res(addr.port);
      });
    });

    const appName = opts.appName ?? readPlistValue(join(srcApp, 'Info.plist'), 'CFBundleName') ?? 'App';
    const probeDirReal = mkdtempSync(join(workDir, 'src-'));
    const probeEntry = join(probeDirReal, 'index.js');
    const rawBundlePath = join(probeDirReal, 'raw.bundle.js');
    const finalBundlePath = join(probeDirReal, 'main.jsbundle');

    writeFileSync(join(workDir, 'package.json'), JSON.stringify({ name: 'rn-globals-probe', private: true }), 'utf8');
    cpSync(srcApp, join(workDir, 'Probe.app'), { recursive: true });
    execFileSync('/usr/libexec/PlistBuddy', [
      '-c',
      `Set :CFBundleIdentifier ${TEMP_PROBE_BUNDLE_ID}`,
      join(workDir, 'Probe.app/Info.plist'),
    ]);

    writeFileSync(join(probeDirReal, 'package.json'), JSON.stringify({ name: 'rn-probe', private: true }), 'utf8');
    writeFileSync(probeEntry, buildRnEntryScript({ port, appName, setupEntry }), 'utf8');

    await bundleWithMetro({
      rnRoot,
      workDir: probeDirReal,
      entryPath: probeEntry,
      outBundlePath: rawBundlePath,
    });

    const combined = buildRnBeforePrelude() + readFileSync(rawBundlePath, 'utf8');
    writeFileSync(finalBundlePath, combined, 'utf8');
    cpSync(finalBundlePath, join(workDir, 'Probe.app/main.jsbundle'));
    try {
      execFileSync('codesign', ['--force', '--sign', '-', '--deep', join(workDir, 'Probe.app')], { stdio: 'ignore' });
    } catch {}

    const dumpPromise = new Promise<{
      before: RuntimeSnapshot;
      afterSetupEnv: RuntimeSnapshot;
      afterMount: RuntimeSnapshot;
    }>((res, rej) => {
      const timer = setTimeout(
        () => rej(new Error(`Timed out after ${timeoutMs}ms waiting for RN probe dump`)),
        timeoutMs,
      );
      server.on('request', (req, response) => {
        if (req.method === 'POST' && req.url === '/dump') {
          let body = '';
          req.on('data', (chunk) => {
            body += String(chunk);
          });
          req.on('end', () => {
            clearTimeout(timer);
            response.writeHead(200);
            response.end('ok');
            try {
              res(JSON.parse(body));
            } catch (e) {
              rej(e);
            }
          });
        } else {
          response.writeHead(404);
          response.end();
        }
      });
    });

    execFileSync('xcrun', ['simctl', 'install', udid, join(workDir, 'Probe.app')], { stdio: 'ignore' });
    installed = true;
    execFileSync('xcrun', ['simctl', 'launch', udid, TEMP_PROBE_BUNDLE_ID], { stdio: 'ignore' });

    const payload = await dumpPromise;

    return {
      format: 1,
      runtime: 'react-native',
      rnVersion,
      platform: 'ios',
      capturedAt: new Date().toISOString(),
      before: payload.before,
      afterSetupEnv: payload.afterSetupEnv,
      afterMount: payload.afterMount,
    };
  } finally {
    server.close();
    if (installed) {
      try {
        execFileSync('xcrun', ['simctl', 'terminate', udid, TEMP_PROBE_BUNDLE_ID], { stdio: 'ignore' });
      } catch {}
      try {
        execFileSync('xcrun', ['simctl', 'uninstall', udid, TEMP_PROBE_BUNDLE_ID], { stdio: 'ignore' });
      } catch {}
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}
