import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import shadcnConfig from '../../examples/react-shadcn/bake.config.ts';
import { VARIANTS, onTarget } from '../e2e/parity5/variants.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');

// Burn-down ceiling for examples/react-shadcn/bake.config.ts `css.webOnly`.
// Lower this constant every time a CSS feature lands natively and is removed from webOnly.
const MAX_SHADCN_WEB_ONLY = 8;

// CLI-unmodified shadcn/ui components (must remain free of `./primitives/` stand-in imports).
// Grow this list as each component graduates from stand-in / app-owned rewrite to unmodified CLI source.
const UNMODIFIED_CLI_COMPONENTS = [
  'accordion.tsx',
  'alert.tsx',
  'alert-dialog.tsx',
  'aspect-ratio.tsx',
  'avatar.tsx',
  'badge.tsx',
  'breadcrumb.tsx',
  'button.tsx',
  'button-group.tsx',
  'calendar.tsx',
  'card.tsx',
  'carousel.tsx',
  'checkbox.tsx',
  'collapsible.tsx',
  'command.tsx',
  'context-menu.tsx',
  'dialog.tsx',
  'drawer.tsx',
  'dropdown-menu.tsx',
  'empty.tsx',
  'field.tsx',
  'hover-card.tsx',
  'input.tsx',
  'input-group.tsx',
  'input-otp.tsx',
  'item.tsx',
  'kbd.tsx',
  'label.tsx',
  'menubar.tsx',
  'native-select.tsx',
  'navigation-menu.tsx',
  'pagination.tsx',
  'popover.tsx',
  'progress.tsx',
  'radio-group.tsx',
  'resizable.tsx',
  'scroll-area.tsx',
  'select.tsx',
  'separator.tsx',
  'sheet.tsx',
  'skeleton.tsx',
  'slider.tsx',
  'sonner.tsx',
  'spinner.tsx',
  'switch.tsx',
  'table.tsx',
  'tabs.tsx',
  'textarea.tsx',
  'toggle.tsx',
  'toggle-group.tsx',
  'tooltip.tsx',
];

test('react-shadcn css.webOnly debt never grows above its burn-down cap and has no duplicates', () => {
  const webOnly: string[] = shadcnConfig.css?.webOnly ?? [];
  const unique = new Set(webOnly);
  assert.equal(
    unique.size,
    webOnly.length,
    'examples/react-shadcn/bake.config.ts css.webOnly contains duplicate entries',
  );
  assert.ok(
    webOnly.length <= MAX_SHADCN_WEB_ONLY,
    `css.webOnly grew to ${webOnly.length} (cap ${MAX_SHADCN_WEB_ONLY}): implement the CSS feature natively instead of adding webOnly debt`,
  );
  assert.deepEqual(
    [...(shadcnConfig.targets ?? [])].sort(),
    ['android', 'ios', 'mac', 'web', 'windows'],
    'examples/react-shadcn/bake.config.ts must declare all 5 targets',
  );
});

test('react-shadcn CLI-unmodified component count never regresses and avoids ./primitives stand-ins', () => {
  const uiDir = join(repo, 'examples/react-shadcn/src/components/ui');
  const allFiles = readdirSync(uiDir).filter((f) => f.endsWith('.tsx'));
  assert.ok(allFiles.length >= 51, `expected at least 51 shadcn component files, found ${allFiles.length}`);
  assert.ok(UNMODIFIED_CLI_COMPONENTS.length >= 51);
  for (const file of UNMODIFIED_CLI_COMPONENTS) {
    const full = join(uiDir, file);
    assert.ok(existsSync(full), `missing CLI-unmodified component ${file}`);
    const src = readFileSync(full, 'utf8');
    assert.doesNotMatch(src, /from ['"]\.\/primitives\//, `${file} regressed to importing from ./primitives/ stand-in`);
    assert.doesNotMatch(src, /^\/\/ App-owned/m, `${file} regressed to an app-owned rewrite`);
  }
});

test('parity5 matrix registers react-shadcn, rn-migration, and rn-parity-suite on all 5 platforms', () => {
  const allTargets = ['web', 'ios', 'mac', 'android', 'windows'];
  for (const variant of ['react-shadcn', 'rn-migration', 'rn-parity-suite']) {
    assert.ok(variant in VARIANTS, `missing parity5 variant ${variant}`);
    for (const target of allTargets) {
      assert.ok(onTarget(variant, target), `${variant} must include target ${target}`);
    }
  }
});
