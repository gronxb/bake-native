// The command line of tests/e2e/prepare.ts: text in, options or one error line out.
import { PLATFORMS, type Platform } from './plan.ts';

export interface Options {
  platform: Platform;
  only: string[];
  skipHost: boolean;
  skipBundles: boolean;
  jobs: number;
  force: boolean;
  list: boolean;
  abis?: string;
}

export type Parsed = { ok: true; options: Options } | { ok: false; help: boolean; message?: string };

/** Half the cores, six at most: each `bake build` runs Vite, hermesc and the frame tool on cores of its own. */
export function defaultJobs(cores: number): number {
  return Math.max(1, Math.min(6, Math.floor(cores / 2)));
}

export function usage(jobs: number): string {
  return `usage: node tests/e2e/prepare.ts <${PLATFORMS.join('|')}> [options]

Builds what \`pnpm e2e:<platform>\` runs against.

  web       every catalog example for the web            <example>/dist/web
  macos     every catalog example for the desktop host   <example>/dist/mac
            and the host app                             tests/e2e/.out/desktop/mac/BakeNative E2E.app
  windows   every catalog example for the desktop host   <example>/dist/windows
            and the host, its probe and the Hermes DLLs  tests/e2e/.out/desktop/windows/
  macos, windows: a bundle that calls native modules the stock host lacks also gets the app's
            native module plugin, as bake package desktop builds it   <example>/dist/<target>/<plugin file>
  ios       the Brownfield host for the iOS Simulator    examples/ios-brownfield (build-octane.sh, build-rust-apple.sh, xcodegen, xcodebuild)
  android   the Brownfield host APK                      examples/android-brownfield/make.ts --e2e --no-run

options:
  --only <a,b,c>   only these bundles: catalog example directories (examples/router) or screens (react/router)
  --skip-host      the bundles only
  --skip-bundles   the host only
  --jobs <n>       bundle builds at a time (default ${jobs}; web, macos, windows)
  --force          build bundles that are up to date too (web, macos, windows)
  --list           print the plan and exit
  --abis <a,b>     android: the APK's ABIs (make.ts builds arm64-v8a by default)
  -h, --help       this text

A bundle is up to date when prepare built it after the last change to the catalog's app
directories, packages/, registry/ and pnpm-lock.yaml, and nothing has rewritten it since.
Exit code: 0 when everything was built or up to date, 1 when anything failed, 2 on a usage error.`;
}

const list = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export function parseArgs(argv: readonly string[], cores: number): Parsed {
  const fail = (message: string): Parsed => ({ ok: false, help: false, message });
  const options: Omit<Options, 'platform'> = {
    only: [],
    skipHost: false,
    skipBundles: false,
    jobs: defaultJobs(cores),
    force: false,
    list: false,
  };
  let platform: string | undefined;
  // `--only=a` and `--only a`; a bare `--` is what `pnpm run` puts before forwarded arguments.
  const args = argv.filter((arg) => arg !== '--');
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = args[i].startsWith('--') ? splitFlag(args[i]) : [args[i], undefined];
    const value = () => inline ?? (args[i + 1] !== undefined && !args[i + 1].startsWith('-') ? args[++i] : undefined);
    if (name === '-h' || name === '--help') return { ok: false, help: true };
    else if (name === '--skip-host') options.skipHost = true;
    else if (name === '--skip-bundles') options.skipBundles = true;
    else if (name === '--force') options.force = true;
    else if (name === '--list') options.list = true;
    else if (name === '--only') {
      const tokens = list(value() ?? '');
      if (!tokens.length) return fail('--only needs a list: --only examples/router,react/router');
      options.only.push(...tokens);
    } else if (name === '--jobs') {
      const jobs = Number(value());
      if (!Number.isInteger(jobs) || jobs < 1) return fail('--jobs needs a whole number above 0');
      options.jobs = jobs;
    } else if (name === '--abis') {
      const abis = list(value() ?? '');
      if (!abis.length) return fail('--abis needs a list: --abis arm64-v8a,x86_64');
      options.abis = abis.join(',');
    } else if (name.startsWith('-')) return fail(`unknown option ${args[i]}`);
    else if (platform !== undefined) return fail(`one platform at a time (got ${platform} and ${name})`);
    else platform = name;
  }
  if (platform === undefined) return fail(`name a platform: ${PLATFORMS.join(', ')}`);
  if (!(PLATFORMS as readonly string[]).includes(platform))
    return fail(`unknown platform ${platform} (${PLATFORMS.join(', ')})`);
  if (options.skipBundles && (options.skipHost || platform === 'web'))
    return fail(
      platform === 'web'
        ? 'web has no host: --skip-bundles leaves nothing to build'
        : '--skip-host with --skip-bundles leaves nothing to build',
    );
  if (options.abis && platform !== 'android') return fail('--abis is an android option');
  return { ok: true, options: { platform: platform as Platform, ...options } };
}

function splitFlag(arg: string): [string, string | undefined] {
  const at = arg.indexOf('=');
  return at < 0 ? [arg, undefined] : [arg.slice(0, at), arg.slice(at + 1)];
}
