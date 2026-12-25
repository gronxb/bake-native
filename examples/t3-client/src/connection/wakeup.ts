// Adapted from T3 Code, apps/mobile/src/connection/app-state-wakeups.ts
// (MIT, Copyright (c) 2026 T3 Tools Inc.).
const LONG_BACKGROUND_MS = 10_000;

/** What the app's return means for the connection; null when it never left the foreground. */
export function wakeupAfter(
  backgroundedAt: number | null,
  activeAt: number,
): 'application-active-probe' | 'application-active-long' | null {
  if (backgroundedAt === null) return null;
  return activeAt - backgroundedAt >= LONG_BACKGROUND_MS ? 'application-active-long' : 'application-active-probe';
}
