// Lightweight Chromium visual parity checks integrated into the five-platform E2E suite.
// Run alone with `pnpm e2e:<platform> --tag parity` (ios, android, macos, windows); included
// automatically in normal `pnpm e2e:<platform>` runs. Shares one static HTTP server and one
// Playwright Chromium browser per device scale factor across tests on a worker.
import { expect } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import {
  checkVisualParity,
  type ChromiumParityPool,
  parityTest,
  type VisualParityScreen,
} from '../../support/visual-parity/index.ts';

const NATIVE_PLATFORMS = only(['ios', 'android', 'macos', 'windows'], 'compares native rendering against Chromium');

const SCREENS: readonly VisualParityScreen[] = [
  {
    id: 'images',
    waitReady: async (screen) => {
      await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();
      await expect(screen.getByText('Text over a background image', { exact: true })).toBeVisible();
      await expect(screen.getByRole('image', 'both attributes')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByRole('image', 'natural'),
      webSelector: 'img[alt="natural"]',
    },
    scaleProbe: {
      locate: (screen) => screen.getByRole('image', 'both attributes'),
      metric: 'width',
      expectedCss: 90,
    },
  },
  {
    id: 'images-react',
    waitReady: async (screen) => {
      await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();
      await expect(screen.getByText('Text over a background image', { exact: true })).toBeVisible();
      await expect(screen.getByRole('image', 'scroll svg')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByRole('image', 'natural'),
      webSelector: 'img[alt="natural"]',
    },
    scaleProbe: {
      locate: (screen) => screen.getByRole('image', 'both attributes'),
      metric: 'width',
      expectedCss: 90,
    },
    // `APNG_DOT` intentionally animates continuously between blue and teal frames on native
    // while Chromium captures with `animations: 'disabled'`.
    maskSelectors: ['img[alt="animated apng"]'],
  },
  {
    id: 'sticky',
    waitReady: async (screen) => {
      await expect(screen.getByTestId('bar')).toBeVisible();
      await expect(screen.getByTestId('footer')).toBeVisible();
      await expect(screen.getByTestId('edge-pad')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByTestId('bar'),
      webSelector: '[data-testid="bar"]',
    },
    bottomAnchor: {
      locate: (screen) => screen.getByTestId('footer'),
    },
    scaleProbe: {
      locate: (screen) => screen.getByTestId('edge-pad'),
      metric: 'height',
      expectedCss: 320,
    },
  },
  {
    id: 'sticky-react',
    waitReady: async (screen) => {
      await expect(screen.getByTestId('bar')).toBeVisible();
      await expect(screen.getByTestId('footer')).toBeVisible();
      await expect(screen.getByTestId('edge-pad')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByTestId('bar'),
      webSelector: '[data-testid="bar"]',
    },
    bottomAnchor: {
      locate: (screen) => screen.getByTestId('footer'),
    },
    scaleProbe: {
      locate: (screen) => screen.getByTestId('edge-pad'),
      metric: 'height',
      expectedCss: 320,
    },
  },
  {
    id: 'scroll',
    waitReady: async (screen) => {
      await expect(screen.getByTestId('list')).toBeVisible();
      await expect(screen.getByTestId('panel')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByTestId('list'),
      webSelector: '[data-testid="list"]',
    },
    scaleProbe: {
      locate: (screen) => screen.getByTestId('list'),
      metric: 'height',
      expectedCss: 230,
    },
  },
  {
    id: 'scroll-react',
    waitReady: async (screen) => {
      await expect(screen.getByTestId('list')).toBeVisible();
      await expect(screen.getByTestId('panel')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByTestId('list'),
      webSelector: '[data-testid="list"]',
    },
    scaleProbe: {
      locate: (screen) => screen.getByTestId('list'),
      metric: 'height',
      expectedCss: 230,
    },
  },
  {
    id: 'view-defaults-react',
    waitReady: async (screen) => {
      await expect(screen.getByTestId('view-stage')).toBeVisible();
      await expect(screen.getByTestId('fade-box')).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByTestId('view-stage'),
      webSelector: '[data-testid="view-stage"]',
    },
    scaleProbe: {
      locate: (screen) => screen.getByTestId('view-stage'),
      metric: 'width',
      expectedCss: 100,
    },
  },
  {
    id: 'starter-app',
    waitReady: async (screen) => {
      await expect(screen.getByText('octane', { exact: true })).toBeVisible();
      await expect(screen.getByText('Quick start', { exact: true })).toBeVisible();
    },
    topLandmark: {
      locate: (screen) => screen.getByText('BakeNative', { exact: true }),
      webSelector: '.brand',
    },
    scaleProbe: {
      // `.appbar` has `padding: 16px 24px`, so `.brand` starts at x = 24 CSS px.
      locate: (screen) => screen.getByText('BakeNative', { exact: true }),
      metric: 'x',
      expectedCss: 24,
    },
    colorScheme: 'auto',
  },
];

for (const spec of SCREENS) {
  parityTest(
    `${spec.id} matches Chromium`,
    { tags: [...scenarioTags(spec.id), 'parity'], ...NATIVE_PLATFORMS },
    async ({ app, device, platform, screen, parityPool }: Fixtures & { parityPool: ChromiumParityPool }) => {
      await checkVisualParity({ app, device, platform, screen, parityPool }, spec);
    },
  );
}
