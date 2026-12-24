import { androidArms } from '../../../benchmarks/android-arms.ts';
import { describe, expect, IOS_ARMS, test } from './fixtures';

const RUNS = Number(process.env.BENCH_COIN_RUNS ?? 3);

describe('A: 5,000-Coin Virtualized List (20 Hz Live Quotes + Scroll)', () => {
  test('A1: 4-way 20 Hz CoinList scroll benchmark', async ({ benchDevice, benchRunner }) => {
    const arms = benchDevice.platform === 'android' ? androidArms('A') : IOS_ARMS.coinlist20hzRows;
    const rows = await benchRunner.runCoinList20Hz(arms, RUNS);
    expect(rows.length).toBe(4);
  });
});
