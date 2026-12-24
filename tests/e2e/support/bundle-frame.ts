import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The first-screen snapshot of a built bundle, as its manifest.json names it; null without one. */
export function bundleFrame(bundle: string): string | null {
  const { frame } = JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf8'));
  return frame?.file ?? null;
}
