import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/safe-area and tests/safe-area/react in a browser: SafeAreaView is one div whose own padding
// is the viewport's top inset, with the header inside it (no wrapper).
for (const id of ['safe-area', 'safe-area-react'] as const) {
  test(
    (id === 'safe-area' ? 'Octane' : 'React') + ' SafeAreaView: the header uses the viewport top inset on one div',
    {
      tags: [...scenarioTags(id), 'a11y'],
      ...only(['web'], 'reads the element SafeAreaView renders and its computed padding from the DOM'),
    },
    async ({ app, device, platform, screen, browser }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByTestId('bar').waitFor();

      const padding = await browser!.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('[data-testid="bar"]')!;
        bar.style.setProperty('--reference-inset', 'env(safe-area-inset-top)');
        const computed = getComputedStyle(bar);
        const child = bar.firstElementChild;
        return {
          tag: bar.localName,
          child: child?.localName,
          childRole: child?.getAttribute('role'),
          childLevel: child?.getAttribute('aria-level'),
          inline: bar.style.paddingTop,
          actual: computed.paddingTop,
          expected: computed.getPropertyValue('--reference-inset').trim(),
        };
      });

      expect(padding).toEqual({
        tag: 'div',
        child: 'span',
        childRole: 'heading',
        childLevel: '1',
        inline: 'env(safe-area-inset-top)',
        actual: '0px',
        expected: '0px',
      });
    },
  );
}
