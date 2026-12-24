// The 5,000-coin input of every CoinList benchmark app. The apps import it from the cache.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CACHE_DIR, REPO } from './fingerprint.ts';

export const COIN_DATA = resolve(CACHE_DIR, 'coins.json');

export function prepareCoinData() {
  if (!existsSync(COIN_DATA)) {
    mkdirSync(CACHE_DIR, { recursive: true });
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
      resolve(REPO, 'benchmarks/apps/coins.py'),
      COIN_DATA,
    ]);
  }
  // Expo Exact bench/crypto-list/data.sha256. All four arms must bundle the same input.
  const digest = createHash('sha256').update(readFileSync(COIN_DATA)).digest('hex');
  if (digest !== 'd583ce23274bb64785250caa204e860701886243df18161d9d57fbf993618033') {
    throw new Error(`CoinList fixture mismatch at ${COIN_DATA}. Remove it and rerun prepare.`);
  }
}
