// Cross-platform Chrome / Chromium / Edge discovery and safe launcher for BakeNative DevTools.
// Always spawns executables directly with argv arrays (never shell string interpolation).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface LaunchResult {
  launched: boolean;
  browser?: string;
  url: string;
  reason?: string;
}

export interface BrowserLauncherDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  spawnProcess?: (command: string, args: string[]) => void;
}

function defaultSpawn(command: string, args: string[]): void {
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: false });
  child.on('error', () => {});
  child.unref();
}

/** Find an installed Chromium-based browser (Chrome, Edge, Brave, Chromium) for DevTools. */
export function findChromeExecutable(deps: BrowserLauncherDeps = {}): string | null {
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const exists = deps.exists ?? existsSync;

  for (const key of ['BAKE_DEVTOOLS_BROWSER', 'BAKE_TEST_BROWSER']) {
    const custom = env[key]?.trim();
    if (custom && exists(custom)) return custom;
  }

  const candidates: string[] = [];
  if (platform === 'win32') {
    const pf = env.PROGRAMFILES ?? 'C:\\Program Files';
    const pf86 = env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)';
    const local = env.LOCALAPPDATA ?? '';
    candidates.push(
      join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
      join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
      ...(local ? [join(local, 'Google\\Chrome\\Application\\chrome.exe')] : []),
      join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
      join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
      join(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
    );
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/snap/bin/chromium',
    );
  }

  return candidates.find((p) => exists(p)) ?? null;
}

/** Validate that a URL is a well-formed loopback HTTP or Chrome devtools:// URL with no shell/control chars. */
export function isSafeLaunchUrl(url: string): boolean {
  if (!url || /[\s\r\n\0"'`$;|<>]/.test(url)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:') {
      return (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') && Boolean(parsed.port);
    }
    if (parsed.protocol === 'devtools:') {
      return parsed.hostname === 'devtools' && parsed.pathname.startsWith('/bundled/');
    }
    return false;
  } catch {
    return false;
  }
}

/** Open a URL in the OS default browser safely (used as fallback when Chrome isn't installed). */
export function openDefaultBrowser(url: string, deps: BrowserLauncherDeps = {}): boolean {
  if (!isSafeLaunchUrl(url)) return false;
  const platform = deps.platform ?? process.platform;
  const spawnProc = deps.spawnProcess ?? defaultSpawn;
  if (platform === 'win32') {
    // Single-quoted literal in PowerShell treats `&` and all characters verbatim (no shell parsing).
    const quoted = url.replaceAll("'", "''");
    spawnProc('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${quoted}'`]);
    return true;
  }
  if (platform === 'darwin') {
    spawnProc('open', [url]);
    return true;
  }
  spawnProc('xdg-open', [url]);
  return true;
}

/**
 * Launch Chrome DevTools:
 *  - For web targets (`mode: 'web-with-devtools'`): opens the web URL in Chrome with
 *    `--auto-open-devtools-for-tabs` so Chrome DevTools opens automatically alongside the app.
 *  - For HTTP DevTools frontend (`mode: 'browser-tab'`): opens the HTTP URL in a normal
 *    browser tab (Chrome/Chromium when installed, otherwise OS default browser).
 *  - For standalone DevTools windows (`mode: 'devtools-app'`): opens the URL in Chrome app
 *    mode (`--app=<url>`).
 *  - For raw `devtools://` URLs (`mode: 'devtools-protocol'`): opens the URL in Chrome.
 */
export function launchChromeDevTools(
  options: {
    url: string;
    mode: 'web-with-devtools' | 'devtools-app' | 'devtools-protocol' | 'browser-tab';
  },
  deps: BrowserLauncherDeps = {},
): LaunchResult {
  const { url, mode } = options;
  if (!isSafeLaunchUrl(url)) {
    return { launched: false, url, reason: 'refused non-local URL' };
  }
  const spawnProc = deps.spawnProcess ?? defaultSpawn;
  const chrome = findChromeExecutable(deps);
  if (chrome) {
    if (mode === 'web-with-devtools') {
      spawnProc(chrome, ['--auto-open-devtools-for-tabs', url]);
    } else if (mode === 'devtools-app') {
      spawnProc(chrome, [`--app=${url}`]);
    } else {
      spawnProc(chrome, [url]);
    }
    return { launched: true, browser: chrome, url };
  }
  // Fallback: only http:// URLs work via the OS default browser handler (devtools:// needs Chrome).
  if (url.startsWith('http://')) {
    openDefaultBrowser(url, deps);
    return { launched: true, url, reason: 'opened in default browser (Chrome not found)' };
  }
  return { launched: false, url, reason: 'Chrome/Chromium not found; set BAKE_DEVTOOLS_BROWSER' };
}
