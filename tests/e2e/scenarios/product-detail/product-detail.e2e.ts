import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { launch } from '../../support/product-detail.ts';

test(
  'fetches the linked product and pages through its photos',
  { tags: scenarioTags('product-detail') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'product-detail', launch);
    await expect(screen.getByText('Huawei Matebook X Pro')).toBeVisible({ timeout: 15000 });
    await expect(screen.getByText('$1399.99')).toBeVisible();
    await expect(screen.getByText('Loading details…')).toBeHidden();
    await expect(screen.getByText('Weekend offer')).toBeHidden();
    await expect(screen.getByText('1 / 3')).toBeVisible();
    const photo = screen.getByRole('image').first();
    const box = (await photo.boundingBox())!;
    const y = box.y + box.height / 2;
    await screen.swipe({
      from: { x: box.x + box.width * 0.8, y },
      to: { x: box.x + box.width * 0.2, y },
      duration: 350,
    });
    await expect(screen.getByText('2 / 3')).toBeVisible();
    await screen.getByRole('button', 'Previous').tap();
    await expect(screen.getByText('1 / 3')).toBeVisible();
    await screen.getByRole('button', 'Next').tap();
    await expect(screen.getByText('2 / 3')).toBeVisible();
  },
);
