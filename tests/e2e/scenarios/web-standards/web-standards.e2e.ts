import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/web-standards: verifies the hardened & newly supported Web/ECMA runtime standards
// (Event/CustomEvent/EventTarget, DOMException 25 codes, AbortController/AbortSignal,
// Headers/Request/Response/Blob/File/FormData/FileReader, URL/URLSearchParams, crypto anti-spoofing,
// structuredClone, 18 console methods, performance/PerformanceObserver User Timing,
// requestIdleCallback, and Float16Array) on all five targets.

test(
  'web and ECMA standards conformance suites pass on the live runtime',
  { tags: scenarioTags('web-standards') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'web-standards');
    await expect(screen.getByText('Web Standards Conformance')).toBeVisible();
    await expect(screen.getByText('Ready — 0 / 6 suites run')).toBeVisible();

    await screen.getByRole('button', 'Run all checks').tap();

    await expect(screen.getByText('All 6 suites passed')).toBeVisible({ timeout: 10000 });
    await expect(screen.getByText('Events & DOMException: PASS')).toBeVisible();
    await expect(screen.getByText('AbortController & AbortSignal: PASS')).toBeVisible();
    await expect(screen.getByText('Headers, Request, Response, Blob, File, FormData: PASS')).toBeVisible();
    await expect(screen.getByText('URL, URLSearchParams & Crypto: PASS')).toBeVisible();
    await expect(screen.getByText('structuredClone, Console, Performance, Float16Array: PASS')).toBeVisible();
    await expect(
      screen.getByText('Async Suite (BOM, FormData, FileReader, Timeout, Observer, Idle): PASS'),
    ).toBeVisible();

    await screen.getByRole('button', 'Reset').tap();
    await expect(screen.getByText('Ready — 0 / 6 suites run')).toBeVisible();
  },
);
