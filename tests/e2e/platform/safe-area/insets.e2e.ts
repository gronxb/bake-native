import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/safe-area: "Read insets" reads the four insets in JS, from the `--safe-*` custom properties
// (env(safe-area-inset-*) on :root) through getComputedStyle(ref).getPropertyValue, and the padding
// of a probe box whose CSS uses the same env() values. The app shows both:
// `js <top right bottom left> css <top right bottom left> same|different`. Before native targets
// answered custom properties, the handle turned `--safe-top` into `-SafeTop` and the core threw
// E_UNSUPPORTED, so the readout never appeared on iOS. That the two agree on every target is in
// scenarios/catalog/interactions.e2e.ts; here, the values each kind of screen has.

const READOUT = /^js (\S+) (\S+) (\S+) (\S+) css (\S+) (\S+) (\S+) (\S+) (same|different)$/;

async function readInsets(screen: Fixtures['screen']): Promise<{ js: number[]; css: number[]; same: string }> {
  await screen.getByRole('button', 'Read insets').tap();
  const text = await screen.getByText(READOUT).textContent();
  const m = READOUT.exec(text ?? '');
  if (!m) throw new Error(`readout: ${text}`);
  return { js: m.slice(1, 5).map(Number), css: m.slice(5, 9).map(Number), same: m[9] };
}

test(
  'safe-area insets read in JS are all 0 where nothing covers the page',
  {
    tags: scenarioTags('safe-area'),
    ...only(['web', 'windows'], 'a browser tab and the Windows host window have no safe area: every inset is 0'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'safe-area');
    expect(await readInsets(screen)).toEqual({ js: [0, 0, 0, 0], css: [0, 0, 0, 0], same: 'same' });
  },
);

test(
  'safe-area insets read in JS cover the status bar and the home indicator',
  {
    tags: scenarioTags('safe-area'),
    ...only(['ios'], 'the edge-to-edge screen of an iPhone, drawn under the status bar and above the home indicator'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'safe-area');
    const insets = await readInsets(screen);
    expect(insets.js).toEqual(insets.css);
    expect(insets.same).toBe('same');
    // Portrait: top and bottom are covered.
    expect(insets.js[0]).toBeGreaterThan(0);
    expect(insets.js[2]).toBeGreaterThan(0);
  },
);
