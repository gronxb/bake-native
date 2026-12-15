import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { centerColor, cover, launch } from '../../support/product-detail.ts';

test(
  'binds the title and cover to the baked skeleton without Hermes',
  {
    tags: scenarioTags('product-detail'),
    ...only(['ios', 'android'], 'holds Hermes hydration to show the baked skeleton with the linked title and cover'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'product-detail', { ...launch, holdHydration: true });
    await expect(screen.getByText('Weekend offer')).toBeVisible();
    await expect(screen.getByText('Loading details…')).toBeVisible();
    await expect(screen.getByRole('button', 'Next')).toBeHidden();
    await expect(screen.getByRole('image').first()).toBeVisible();
  },
);

test(
  'paints the exact cover supplied by the link before Hermes starts',
  {
    tags: [...scenarioTags('product-detail'), 'parity'],
    ...only(['ios', 'android'], 'holds Hermes hydration to read the pixels of the cover the baked frame paints'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'product-detail', { ...launch, holdHydration: true });
    const photo = screen.getByRole('image').first();
    await expect(photo).toBeVisible();
    const [red, green, blue] = centerColor(await photo.screenshot('product-preview'));
    expect(red).toBeGreaterThan(180);
    expect(Math.max(green, blue)).toBeLessThan(80);
  },
);

test(
  'keeps the linked cover on failure and replaces it with the returned photos on retry',
  {
    tags: scenarioTags('product-detail'),
    ...only(['web'], 'fails and then answers the product request through the browser route API'),
  },
  async ({ app, browser, platform, screen }: Fixtures) => {
    const endpoint = 'https://dummyjson.com/products/80';
    await browser!.route(endpoint, (route) => route.abort());
    await openScenario({ app, platform }, 'product-detail', launch);
    await expect(screen.getByText('Could not load product details.')).toBeVisible();
    const photo = screen.getByRole('image').first();
    const displayed = async () => centerColor(await photo.screenshot('product-photo'));
    await expect.poll(displayed).toEqual([220, 38, 38]);

    const images = [cover(30, 120, 60), cover(40, 80, 210)];
    await browser!.unroute(endpoint);
    await browser!.route(endpoint, (route) =>
      route.fulfill({
        json: { title: 'Studio edition', price: 99, description: 'Two views', images },
      }),
    );
    await screen.getByRole('button', 'Try again').tap();
    await expect(screen.getByText('Studio edition')).toBeVisible();
    await expect.poll(displayed).toEqual([30, 120, 60]);
    await screen.getByRole('button', 'Next').tap();
    await expect.poll(displayed).toEqual([40, 80, 210]);
  },
);
