import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/header-viewport/react: a 100vh page with a position: fixed; bottom: 0 footer under a
// toggleable <Header>. On every platform, 100vh matches useWindowDimensions().height, the fixed
// footer stays visible, and toggling between opaque, transparent, and hidden header modes updates
// layout cleanly. Mobile-only host-drawn opaque header subtraction and zero-scroll checks live in
// platform/navigation/header-viewport-native.e2e.ts (web and desktop render <Header> as in-flow
// CSS content inside the full root height).
test(
  '100vh page matches useWindowDimensions and keeps fixed bottom footer visible across header modes',
  { tags: scenarioTags('header-viewport-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'header-viewport-react');
    await expect(screen.getByText('mode: large', { exact: true })).toBeVisible();
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    await expect(screen.getByText('Fixed Footer', { exact: true })).toBeVisible();

    await screen.getByText('Transparent', { exact: true }).tap();
    await expect(screen.getByText('mode: transparent', { exact: true })).toBeVisible();
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    await expect(screen.getByText('Fixed Footer', { exact: true })).toBeVisible();

    await screen.getByText('Hidden', { exact: true }).tap();
    await expect(screen.getByText('mode: hidden', { exact: true })).toBeVisible();
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    await expect(screen.getByText('Fixed Footer', { exact: true })).toBeVisible();

    await screen.getByText('Opaque Inline', { exact: true }).tap();
    await expect(screen.getByText('mode: inline', { exact: true })).toBeVisible();
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    await expect(screen.getByText('Fixed Footer', { exact: true })).toBeVisible();
  },
);
