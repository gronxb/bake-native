import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/disabled-styles: the width of each box comes from a rule with :disabled, :enabled or
// :checked. A Pressable matches them as a web <button> does on every target, a View never does.
const BOXES = ['save', 'mark', 'after', 'plain', 'on'] as const;
type Widths = Record<(typeof BOXES)[number], number>;

/** The width of every box in CSS px; `unit` is 100 CSS px wide. */
async function widths(screen: Screen): Promise<Widths> {
  const width = async (id: string) => (await screen.getByTestId(id).boundingBox()).width;
  const unit = (await width('unit')) / 100;
  const out = {} as Widths;
  for (const id of BOXES) out[id] = Math.round((await width(id)) / unit);
  return out;
}

const DISABLED = { save: 200, mark: 80, after: 160, plain: 60 };
const ENABLED = { save: 120, mark: 20, after: 40, plain: 60 };

for (const id of ['disabled-styles', 'disabled-styles-react'] as const) {
  test(
    `${id}: disabled and checked styles follow the state of the control`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByTestId('state')).toHaveText('Save off, sound off');
      expect(await widths(screen)).toEqual({ ...DISABLED, on: 30 });

      await screen.getByRole('button', 'Switch Save').tap();
      await expect(screen.getByTestId('state')).toHaveText('Save on, sound off');
      expect(await widths(screen)).toEqual({ ...ENABLED, on: 30 });

      await screen.getByRole('button', 'Switch sound').tap();
      await expect(screen.getByTestId('state')).toHaveText('Save on, sound on');
      expect(await widths(screen)).toEqual({ ...ENABLED, on: 140 });

      await screen.getByRole('button', 'Switch Save').tap();
      await screen.getByRole('button', 'Switch sound').tap();
      await expect(screen.getByTestId('state')).toHaveText('Save off, sound off');
      expect(await widths(screen)).toEqual({ ...DISABLED, on: 30 });
    },
  );
}
