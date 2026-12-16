#!/usr/bin/env node
// Project MCP launcher for `e2e mcp` (https://e2e.com/docs/reference/mcp).
// Keeps stdio strictly clean for JSON-RPC (no pnpm banner noise), adds tests/e2e/node_modules/.bin
// to PATH so `agent-device` resolves reliably, and auto-detects a single attached Android device
// when E2E_ANDROID_SERIAL / E2E_ANDROID_DEVICE are not explicitly provided.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const e2eEntry = require.resolve('e2e');
const e2eBin = join(dirname(e2eEntry), 'cli/bin.js');

const env: NodeJS.ProcessEnv = { ...process.env };
const localBin = join(here, 'node_modules/.bin');
if (existsSync(localBin)) {
  env.PATH = `${localBin}${delimiter}${env.PATH ?? ''}`;
}

function detectSingleAndroidDevice(): { serial: string; device?: string } | null {
  try {
    const out = execFileSync('adb', ['devices', '-l'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const devices = out
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => /\sdevice(\s|$)/.test(line))
      .map((line) => {
        const serial = line.split(/\s+/)[0];
        const modelMatch = line.match(/\bmodel:(\S+)/);
        const device = modelMatch ? modelMatch[1].replaceAll('_', ' ') : undefined;
        return { serial, device };
      })
      .filter((d) => d.serial !== 'emulator-5554');
    return devices.length === 1 ? devices[0] : null;
  } catch {
    return null;
  }
}

if (!env.E2E_ANDROID_SERIAL && !env.E2E_ANDROID_DEVICE) {
  const detected = detectSingleAndroidDevice();
  if (detected) {
    env.E2E_ANDROID_SERIAL = detected.serial;
    if (detected.device) env.E2E_ANDROID_DEVICE = detected.device;
  }
}

const userArgs = process.argv.slice(2);
const hasConfig = userArgs.includes('--config') || userArgs.some((a) => a.startsWith('--config='));
const args = [e2eBin, 'mcp', ...(hasConfig ? [] : ['--config', resolve(here, 'e2e.config.ts')]), ...userArgs];

const child = spawn(process.execPath, args, {
  cwd: here,
  env,
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
