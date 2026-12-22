import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const app = join(import.meta.dirname, '../../../../benchmarks/apps/bake-native').replaceAll('\\', '/');

/** Two coins in place of the generated 5,000 (`benchmarks/.cache/coins.json`, not in the repository). */
export const COINS = [
  { id: 'a', name: 'Alpha', ticker: 'ALP', color: '#123456', price: 10, change24h: 50, series: [1, 2, 3] },
  { id: 'b', name: 'Beta', ticker: 'BET', color: '#654321', price: 20, change24h: -50, series: [3, 2, 1] },
];

/** Calls `run` with an entry that has the benchmark's App and its quotes. */
export async function withCoinList<T>(name: string, extra: string, run: (entry: string) => Promise<T>): Promise<T> {
  const entry = join(import.meta.dirname, `.coinlist-${name}.tsrx`);
  writeFileSync(
    entry,
    `import { App, CoinSlot } from '${app}/coinlist-octane/src/App.tsrx';
import { COINS, QUOTES } from '${app}/coinlist-shared/quotes.js';
${extra}
export { App, COINS, QUOTES };`,
  );
  try {
    return await run(entry);
  } finally {
    rmSync(entry);
  }
}
