// The same checkout must select the same archive in the producer and the npm release.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { hermesInputsHash } from '../ci-hermes-inputs.ts';

export const hosts = {
  'darwin-arm64': { runner: 'xcode-27', target: 'apple' },
  'darwin-x64': { runner: 'macos-15-intel', target: null },
  'linux-x64': { runner: 'ubuntu-22.04', target: 'android' },
  'win32-x64': { runner: 'windows-2022', target: 'windows' },
} as const;

export function prebuildTag(key: string, commit: string, compiler: string, recipe: string, inputs = hermesInputsHash) {
  if (!Object.hasOwn(hosts, key)) throw new Error(`Unknown Hermes host: ${key}`);
  const { target } = hosts[key as keyof typeof hosts];
  const digest = createHash('sha256')
    .update(JSON.stringify([compiler, recipe, target && inputs(target)]))
    .digest('hex');
  return `hermes-${key}-${commit}-${digest.slice(0, 24)}`;
}

// Only a missing release can schedule a build. Permission and network errors must surface.
export async function hasArchive(tag: string, request = fetch) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  const response = await request(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/releases/tags/${tag}`, {
    headers: { Authorization: `Bearer ${GH_TOKEN}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Looking up ${tag}: HTTP ${response.status}`);
  const release = await response.json();
  return !release.draft && release.assets.some((asset) => asset.name === 'hermes.tar.gz' && asset.state === 'uploaded');
}

if (import.meta.main) {
  const read = (file: string) => readFileSync(file, 'utf8');
  const { hermes, toolchain } = JSON.parse(read('packages/core/compat.json'));
  const compiler = read('tools/build-hermes/hermesc.ts');
  const recipe = read('.github/workflows/hermes.yml') + read('tools/release/hermes-notices.ts');
  const build = process.argv[2] === '--missing';
  const entries = await Promise.all(
    Object.keys(toolchain).map(async (key) => {
      const tag = prebuildTag(key, hermes.commit, compiler, recipe);
      const entry = { key, tag, runner: hosts[key].runner };
      if (build) return (await hasArchive(tag)) ? null : entry;
      // A push may start both workflows. Wait on Linux before reserving a Mac or Windows runner.
      while (!(await hasArchive(tag))) {
        if (process.env.GITHUB_EVENT_NAME !== 'push') throw new Error(`Missing ${tag}. Run hermes.yml on main first.`);
        console.error(`Waiting for hermes.yml to publish ${tag}`);
        await delay(60_000);
      }
      return entry;
    }),
  );
  console.log(JSON.stringify(entries.filter(Boolean)));
}
