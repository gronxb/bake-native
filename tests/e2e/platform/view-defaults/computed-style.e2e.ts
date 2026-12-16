import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// React View and Text with class rules (tests/view-defaults/app): in Chromium the class values
// are also the computed values of the elements View and Text render. What a user sees of them on
// every target (boxes, the drawn border, the accessibility tree) is scenarios/view-defaults.

test(
  'the computed values of View and Text are the class values',
  {
    tags: scenarioTags('view-defaults-react'),
    ...only(['web'], 'reads getComputedStyle in the page: only a browser has computed styles to read'),
  },
  async ({ app, browser, platform, screen }: Fixtures) => {
    await openScenario({ app, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const style = await browser!.evaluate(
      (ids: string[]) =>
        ids.map((id) => {
          const s = getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!);
          return [
            s.position,
            `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
            s.flexDirection,
            s.fontSize,
            s.whiteSpace,
          ];
        }),
      ['view-pin', 'view-row', 'text-label'],
    );
    expect(style[0].slice(0, 2)).toEqual(['absolute', '2px solid rgb(255, 0, 0)']);
    expect(style[1][2]).toBe('row');
    expect(style[2].slice(3)).toEqual(['20px', 'nowrap']);
  },
);
