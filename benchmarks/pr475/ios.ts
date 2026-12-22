// On the Mac hosting this lease, SIM is the local simulator from Simlock.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { env, exec, run, sha, sleep } from './run.ts';
import { kind } from './measure.ts';

const device = env('SIM');
const bundle = 'com.bakenative.bench';
const artifacts = new Map<string, Record<string, string>>();
const sim = (command: string, ...args: string[]) => exec('xcrun', 'simctl', command, device, ...args);
await run({
  extension: 'app',
  hashes(app, subset) {
    // BakeNativeKit links statically. Hash the executable as well as any embedded frameworks.
    const hashes: Record<string, string> = { 'libbake_abi.a': sha(readFileSync(app.slice(0, -4) + '.a')) };
    function add(file: string) {
      hashes[file] = sha(readFileSync(join(app, file)));
    }
    add('BakeBenchIOS');
    const dir = join(app, 'Frameworks');
    if (existsSync(dir))
      for (const file of readdirSync(dir)) {
        if (file.endsWith('.framework')) add('Frameworks/' + file + '/' + file.slice(0, -10));
        if (file.endsWith('.dylib')) add('Frameworks/' + file);
      }
    for (const work of subset) {
      const prefix = 'BenchAssets/' + work + '/';
      add(prefix + 'app.hbc');
      for (const file of readdirSync(join(app, prefix), { recursive: true, encoding: 'utf8' })) {
        if (file !== 'app.hbc' && file.endsWith('.hbc')) add(prefix + file);
      }
    }
    artifacts.set(app, hashes);
    return hashes;
  },
  async launch(app, work, log) {
    sim('install', app);
    const installed = sim('get_app_container', bundle, 'app');
    for (const file of ['BakeBenchIOS', 'BenchAssets/' + work + '/app.hbc']) {
      if (sha(readFileSync(join(installed, file))) !== artifacts.get(app)?.[file])
        throw Error('installed artifact mismatch: ' + file);
    }
    // Use absolute host-side paths and a fresh file per launch.
    const args = [
      'launch',
      '--terminate-running-process',
      '--stdout=' + log,
      '--stderr=' + log + '.err',
      device,
      bundle,
      '-BenchBundle',
      work,
      '-BenchMode',
      kind(work) === 'start' ? 'cold-norrow' : 'cold-commit',
      '-BenchLabel',
      work,
    ];
    exec('xcrun', 'simctl', ...args);
    try {
      for (let i = 0; i < 150; i++) {
        await sleep(100);
        if (!existsSync(log)) continue;
        const raw = readFileSync(log, 'utf8');
        const marker = kind(work) === 'start' ? 'BAKE_IOS_HYDRATED ' : 'PR475 {';
        if (
          raw
            .split('\n')
            .slice(0, -1)
            .some((line) => line.includes(marker))
        )
          return raw;
      }
      throw Error('missing simulator output after 15s, inspect ' + log);
    } finally {
      sim('terminate', bundle);
    }
  },
});
