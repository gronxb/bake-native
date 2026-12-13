import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { mergeBenchmarkSlice } from '../../tests/e2e/bench/bench-lib.ts';
import { composeSectionFromClips } from './capture.ts';
import { composeFourWayVideo } from './compose.ts';

vi.mock('./compose.ts', () => ({
  composeFourWayVideo: vi.fn(async ({ panels, durationSec, slowFactor }) => ({
    order: panels.map((p) => p.id),
    durationSec: durationSec * slowFactor,
  })),
}));

test('Large20 aligns launches and ranks by time to first interaction, then invalidates the video on remeasurement', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'large20-video-'));
  const jsonPath = join(dir, 'latest.json');
  vi.stubEnv('BENCH_LATEST_JSON', jsonPath);
  try {
    const device = {
      deviceKey: 'phone',
      platform: 'ios',
      name: 'Test phone',
      targetName: 'ios-phone',
      deviceId: 'phone',
      model: 'iPhone',
      os: 'iOS',
      refreshHz: 60,
    } as const;
    const rows = ['a', 'b', 'c', 'd'].map((id, i) => ({
      id,
      firstContentMs: 50 + i,
      firstSuccessfulInteractionMs: 100 - i,
      earlyTapSuccessRate: 100,
    }));
    writeFileSync(jsonPath, JSON.stringify({ devices: { phone: { ...device, E: { large20: rows } } } }));
    const clipsByArmId = Object.fromEntries(rows.map(({ id }) => [id, join(dir, id)]));
    for (const file of Object.values(clipsByArmId)) writeFileSync(file, '');
    const meta = await composeSectionFromClips({
      deviceKey: 'phone',
      section: 'E',
      clipsByArmId,
      trimStartsByArmId: { d: 1.5 },
      renderDocs: false,
    });
    const [options] = vi.mocked(composeFourWayVideo).mock.calls[0];
    expect(options.panels[0].trimStartSec).toBeUndefined();
    expect(options).toMatchObject({ platform: 'ios', alignMode: 'launch', slowFactor: 2, fps: 30 });
    expect(options.panels[0]).toMatchObject({
      clipPath: clipsByArmId.d,
      statLine: 'First Frame 53.00 ms\nTime to First Interaction 97.00 ms',
    });
    const section = () => JSON.parse(readFileSync(jsonPath, 'utf8')).devices.phone.E;
    expect(section()).toEqual({ large20: rows, video: meta });
    expect(meta).toMatchObject({ src: '/videos/bench/e-large20-phone.mp4', order: ['d', 'c', 'b', 'a'] });
    mergeBenchmarkSlice(device, 'E', 'large20', rows);
    expect(section().video).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
