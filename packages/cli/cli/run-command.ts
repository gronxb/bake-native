import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { BuildOptions } from './main.ts';
import type { runDesktopDev, runWebDev } from './dev.ts';
import { desktopPackager } from './desktop-app.ts';
import { buildCommand } from '../src/build.ts';
import { reporter } from '../src/terminal.ts';
import { startWebPreviewServer } from '../src/web-preview.ts';

type RunInput = Extract<BuildOptions, { command: 'run' }>;

/** The DevTools flags `bake run` hands to the dev runner unchanged. */
export function runDevtools(opts: Pick<RunInput, 'devtoolsServer' | 'openDevtools' | 'devtoolsPort'>) {
  return { devtoolsServer: opts.devtoolsServer, openDevtools: opts.openDevtools, devtoolsPort: opts.devtoolsPort };
}

export function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
}

/** Resolve the executable inside a packaged desktop standalone product. */
export function resolveDesktopExecutable(
  target: 'mac' | 'windows',
  standaloneOutput: string,
  root?: string,
): string {
  if (target === 'mac') {
    const plist = join(standaloneOutput, 'Contents/Info.plist');
    const exe = existsSync(plist)
      ? readFileSync(plist, 'utf8').match(/<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/)?.[1]
      : null;
    return join(standaloneOutput, 'Contents/MacOS', exe ?? basename(standaloneOutput, '.app'));
  }
  if (standaloneOutput.toLowerCase().endsWith('.exe')) return standaloneOutput;
  const shell = join(standaloneOutput, 'Shell.json');
  if (existsSync(shell)) {
    const { executable } = JSON.parse(readFileSync(shell, 'utf8'));
    if (executable !== undefined) {
      if (typeof executable !== 'string' || !/^[^/\\:]+\.exe$/i.test(executable)) {
        throw new Error(`Invalid Windows executable name in ${shell}.`);
      }
      const path = join(standaloneOutput, executable);
      if (!existsSync(path)) throw new Error(`Windows standalone executable not found at ${path}.`);
      return path;
    }
  }
  if (root) {
    const cargoPath = join(root, 'windows/Cargo.toml');
    if (existsSync(cargoPath)) {
      const toml = readFileSync(cargoPath, 'utf8');
      const bin =
        /\[\[bin\]\][\s\S]*?^name\s*=\s*"([^"]+)"/m.exec(toml)?.[1] ??
        /^\[package\][\s\S]*?^name\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
      if (bin) {
        const candidate = join(standaloneOutput, `${bin}.exe`);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  if (existsSync(standaloneOutput)) {
    const exe = readdirSync(standaloneOutput)
      .filter((entry) => entry.toLowerCase().endsWith('.exe') && entry.toLowerCase() !== 'uninstall.exe')
      .sort()[0];
    if (exe) return join(standaloneOutput, exe);
  }
  throw new Error(`Windows standalone executable not found in ${standaloneOutput}.`);
}

/** Build the command + args to launch a packaged desktop app once (`--release` or `--no-dev`). */
export function desktopLaunchSpec(
  target: 'mac' | 'windows',
  standaloneOutput: string,
  executable: string,
): { cmd: string; args: string[]; cwd: string } {
  if (target === 'mac') {
    return { cmd: 'open', args: ['-n', standaloneOutput], cwd: dirname(standaloneOutput) };
  }
  return { cmd: executable, args: [], cwd: dirname(executable) };
}

export function launchDesktopApp(target: 'mac' | 'windows', standaloneOutput: string, executable: string): void {
  const spec = desktopLaunchSpec(target, standaloneOutput, executable);
  spawn(spec.cmd, spec.args, {
    cwd: spec.cwd,
    stdio: 'ignore',
    detached: true,
    windowsHide: false,
  }).unref();
}

export async function runWebCommand(
  opts: RunInput,
  startDev: typeof runWebDev,
  deps: {
    build?: typeof buildCommand;
    serve?: typeof startWebPreviewServer;
    open?: typeof openBrowser;
    signal?: AbortSignal;
  } = {},
) {
  const open = !opts.json;
  if (!opts.release && !opts.noDev) {
    return startDev({
      root: opts.root,
      port: opts.port,
      open,
      json: opts.json,
      strictAot: opts.strictAot,
      styles: opts.styles,
      ...runDevtools(opts),
    });
  }

  const runBuild = deps.build ?? buildCommand;
  const report = await runBuild(opts);
  if (!report.ok) return;

  const dir = join(opts.out, 'web');
  const startServer = deps.serve ?? startWebPreviewServer;
  const server = await startServer({
    dir,
    port: opts.port ?? 5180,
    portExplicit: opts.port !== undefined,
  });

  const ui = reporter(opts.json);
  const mode = opts.release ? 'release' : 'static';
  if (opts.json) {
    console.log(JSON.stringify({ event: 'launched', target: 'web', url: server.url, port: server.port, mode, dir }));
  } else {
    if (server.fellBack) ui.line('info', `Port ${opts.port ?? 5180} is in use; serving on ${server.url}`);
    ui.line('success', `Serving web (${mode}) at ${server.url}`, `✓ Serving web (${mode}) at ${server.url}`);
    ui.line('info', 'Press Ctrl-C to stop.');
  }

  if (open) (deps.open ?? openBrowser)(server.url);

  await new Promise<void>((done) => {
    const finish = () => {
      process.off('SIGINT', finish);
      process.off('SIGTERM', finish);
      deps.signal?.removeEventListener('abort', finish);
      server.close().finally(done);
    };
    if (deps.signal?.aborted) {
      finish();
      return;
    }
    process.once('SIGINT', finish);
    process.once('SIGTERM', finish);
    deps.signal?.addEventListener('abort', finish, { once: true });
  });
}

export async function runDesktopCommand(
  opts: RunInput,
  target: 'mac' | 'windows',
  startDev: typeof runDesktopDev,
  deps: {
    build?: typeof buildCommand;
    packager?: typeof desktopPackager;
    launch?: typeof launchDesktopApp;
    platform?: NodeJS.Platform;
    arch?: string;
  } = {},
) {
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  if (target === 'mac' && platform !== 'darwin') {
    throw new Error('bake run mac runs on macOS.');
  }
  if (target === 'windows' && (platform !== 'win32' || arch !== 'x64')) {
    throw new Error('bake run windows runs on Windows x64.');
  }

  const launchOnce = Boolean(opts.release || opts.noDev);
  if (opts.host && !launchOnce) {
    const hostPath = resolve(opts.host);
    if (!existsSync(hostPath)) throw new Error(`--host: desktop host not found at ${hostPath}`);
    return startDev({
      root: opts.root,
      target,
      host: hostPath,
      json: opts.json,
      hermesc: opts.hermesc ?? undefined,
      hermescFlags: opts.hermescFlags,
      strictAot: opts.strictAot,
      styles: opts.styles,
      viewport: opts.viewport,
      ...runDevtools(opts),
    });
  }

  if (!opts.desktop?.app) {
    throw new Error('Set app (with a desktop app ID) in bake.config.ts before building a standalone desktop app.');
  }

  const packageStandalone = (deps.packager ?? desktopPackager)({
    root: opts.root,
    out: opts.out,
    bundleOut: join(opts.root, 'dist'),
    target,
    app: opts.desktop.app,
    macPackage: opts.desktop.macPackage,
    windowsPackage: opts.desktop.windowsPackage,
    bakenative: opts.bakenative,
    viewport: opts.viewport,
    release: Boolean(opts.release),
    skipInstaller: true,
    skipSigning: true,
    skipNotarize: true,
  });

  const runBuild = deps.build ?? buildCommand;
  const report = await runBuild({
    ...opts,
    out: join(opts.root, 'dist'),
    packageStandalone,
  });
  if (!report.ok || !report.standalone) return;

  const executable = resolveDesktopExecutable(target, report.standalone, opts.root);
  if (launchOnce) {
    (deps.launch ?? launchDesktopApp)(target, report.standalone, executable);
    const ui = reporter(opts.json);
    const mode = opts.release ? 'release' : 'debug';
    const status = `Launched ${basename(report.standalone)} (${target}, ${mode})`;
    if (opts.json) {
      console.log(
        JSON.stringify({
          event: 'launched',
          target,
          path: report.standalone,
          executable,
          release: Boolean(opts.release),
        }),
      );
    } else {
      ui.line('success', status, '✓ ' + status);
    }
    return;
  }

  return startDev({
    root: opts.root,
    target,
    host: target === 'mac' ? report.standalone : executable,
    managedPlugins: report.standaloneMode === 'prebuilt',
    json: opts.json,
    hermesc: opts.hermesc ?? undefined,
    hermescFlags: opts.hermescFlags,
    strictAot: opts.strictAot,
    styles: opts.styles,
    viewport: opts.viewport,
    ...runDevtools(opts),
  });
}
