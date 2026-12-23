import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { CHROMIUM } from '../../support/intl-languages.ts';
import { CHROMIUM_LIBRARIES } from '../../support/intl-libraries.ts';
import { CHROMIUM_NUMBER_OPTIONS } from '../../support/intl-number-options.ts';

// Intl on every host: tests/intl-format/react formats one fixed instant
// (2026-12-05T15:04:05.678Z) and a few numbers with explicit locales and options after its first
// render, one row "<id> = <value>" each. Every host must show the strings Chromium shows: the web
// target is Chromium, so the table below is checked there too. Android and Windows format through
// the system's ICU (docs/design/hermes-intl.md); before they had Intl, their build failed closed.
// Characters other than ASCII are spelled out: U+00A0 in the euro amount, U+FFE5 in the yen one.
// Android's accessibility text comes from bake-core's semantic tree, which collapses whitespace with
// Rust's split_whitespace (U+00A0 is Unicode White_Space), so there the euro amount reads with a
// space. A U+00A0 in the table also matches a space.

const EXPECTED: Record<string, string> = {
  'date-short': 'Dec 5',
  'date-ko': '2026년 12월 5일 토요일',
  'date-de': '5.12.2026',
  'time-gb': '15:04',
  'date-parts': 'month:Dec|literal: |day:5',
  'num-en': '1,234.5',
  'num-eur': '1.234.567,89\u00a0€',
  'num-jpy': '\uffe55,000',
  'num-percent': '12.3%',
  'num-compact': '1.2M',
  'num-fixed': '3.14',
  'num-unit': '50 km/h',
  'num-parts': 'minusSign:-|currency:$|integer:1|group:,|integer:234|decimal:.|fraction:50',
  'sort-de': 'a A ä b Z',
  'sort-sv': 'a z ä',
  'sort-numeric': '1 9 10',
  'upper-tr': 'İ',
  zone: 'UTC',
};

/** Opens the app and waits for the effect's rows (iOS and Android: the launch opens the catalog row). */
async function open({ app, device, platform, screen }: Fixtures) {
  await openScenario({ app, device, platform }, 'intl-format');
  await expect(screen.getByText(/^formatted$/)).toBeVisible();
}

const exact = (s: string) =>
  new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\u00a0/g, '[\u00a0 ]')}$`);

test(
  'dates, numbers, collation and case mapping match Chromium for explicit locales',
  { tags: scenarioTags('intl-format') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const wrong: string[] = [];
    for (const [id, value] of Object.entries(EXPECTED)) {
      const row = screen.getByText(exact(`${id} = ${value}`));
      try {
        await expect(row).toBeVisible({ timeout: 10000 });
      } catch {
        const shown = await screen
          .getByText(new RegExp(`^${id} = `))
          .textContent()
          .catch(() => '(no row)');
        wrong.push(`${id}: expected ${JSON.stringify(`${id} = ${value}`)}, shown ${JSON.stringify(shown)}`);
      }
    }
    expect(wrong.join('\n'), 'rows that differ from Chromium').toBe('');
  },
);

test(
  'toLocaleDateString without a locale formats with the default locale',
  { tags: scenarioTags('intl-format') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const locale = String(await screen.getByText(/^default-locale = /).textContent())
      .replace(/^default-locale = /, '')
      .trim();
    expect(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(locale), `a BCP 47 default locale, not ${JSON.stringify(locale)}`).toBe(
      true,
    );
    // Node's ICU stands in for Chromium's here: the same call with the locale the host reports.
    const value = new Date(Date.UTC(2026, 11, 5, 15, 4, 5, 678)).toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    await expect(screen.getByText(exact(`default-date = ${value}`))).toBeVisible();
  },
);

for (const [group, rows] of Object.entries({ ...CHROMIUM, ...CHROMIUM_NUMBER_OPTIONS, ...CHROMIUM_LIBRARIES })) {
  test(
    `${group} match Chromium`,
    { tags: scenarioTags('intl-format') },
    async ({ app, device, platform, screen }: Fixtures) => {
      await open({ app, device, platform, screen });
      await screen.getByRole('button', `show ${group}`).tap();
      await expect(screen.getByText(new RegExp(`^formatted ${group}$`))).toBeVisible();
      // Read every row before failing, so that one run lists all differences.
      const wrong: string[] = [];
      for (const [id, value] of Object.entries(rows)) {
        const start = `${group}-${id} = `;
        const shown = String(await screen.getByText(new RegExp(`^${start}`)).textContent()).trim();
        if (shown !== start + value) wrong.push(`${start}${shown.slice(start.length)}   (Chromium: ${value})`);
      }
      expect(wrong.join('\n'), 'rows that differ from Chromium').toBe('');
    },
  );
}
