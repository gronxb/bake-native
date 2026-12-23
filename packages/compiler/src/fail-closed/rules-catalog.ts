// Declarative Fail-Closed Rule Registry (modeled on react-doctor's rule catalog).
// Every fail-closed rule has a stable ID, category, severity, explanation, fix guidance,
// and docs reference so `bake check --list-rules`, `bake check --explain <rule>`,
// terminal reports, and JSON/agent consumers share one authoritative source.
// The rules of each category are in `./catalog/`; this module joins them.
import { DOM_ELEMENT_RULES } from './catalog/dom-elements.ts';
import { EVENT_RULES } from './catalog/events.ts';
import { FAMILY_RULES } from './catalog/families.ts';
import { FIRST_SCREEN_RULES } from './catalog/first-screen.ts';
import { GLOBAL_MEMBER_RULES } from './catalog/global-members.ts';
import { GLOBAL_RULES } from './catalog/globals.ts';
import { IMPORT_RULES } from './catalog/imports.ts';
import { INTL_RULES } from './catalog/intl.ts';
import { MARKUP_RULES } from './catalog/markup.ts';
import { MODULE_RULES } from './catalog/modules.ts';
import { WORKER_RULES } from './catalog/workers.ts';
import type { FailClosedCategory, FailClosedRuleSpec } from './catalog/spec.ts';

export type { FailClosedCategory, FailClosedRuleSpec };

export const FAIL_CLOSED_CATEGORIES: Record<FailClosedCategory, { label: string; order: number }> = {
  globals: { label: 'Globals & Web APIs', order: 1 },
  'global-members': { label: 'Partial Global Members', order: 2 },
  'dom-elements': { label: 'Element Handles & Page DOM', order: 3 },
  markup: { label: 'Markup, Attributes & Primitives', order: 4 },
  events: { label: 'Events & Listeners', order: 5 },
  css: { label: 'CSS & Styling', order: 6 },
  intl: { label: 'Intl & Locales', order: 7 },
  imports: { label: 'Imports & Runtime Modules', order: 8 },
  modules: { label: 'Native Modules & Permissions', order: 9 },
  workers: { label: 'Dedicated Workers', order: 10 },
  ui: { label: 'Universal UI & SwiftUI', order: 11 },
  'first-screen': { label: 'First-Screen Bake & Resumability', order: 12 },
  aot: { label: 'AOT Fast Path', order: 13 },
};

export const FAIL_CLOSED_RULES: readonly FailClosedRuleSpec[] = /* @__PURE__ */ (() => [
  ...GLOBAL_RULES,
  ...GLOBAL_MEMBER_RULES,
  ...DOM_ELEMENT_RULES,
  ...MARKUP_RULES,
  ...EVENT_RULES,
  ...INTL_RULES,
  ...IMPORT_RULES,
  ...WORKER_RULES,
  ...MODULE_RULES,
  ...FIRST_SCREEN_RULES,
  ...FAMILY_RULES,
])();
