import { webTarget as servedWeb } from '@bake-native/testing/targets';
import { web } from '@e2e-dev/web';
import { notesHeaded } from '../support/hosted-only.ts';
import { VIEWPORT } from '../support/viewport.ts';

/** Chromium over the repository root, which holds every catalog example's `dist/web`. */
export function webTarget() {
  const target = servedWeb(web, {
    name: 'web',
    browser: 'chromium',
    root: '../..',
    viewport: { ...VIEWPORT },
    log: '.e2e/logs/web.log',
    app: { permissions: { 'clipboard-read': 'grant', 'clipboard-write': 'grant' } },
  });
  return { ...target, engine: notesHeaded(target.engine) };
}
