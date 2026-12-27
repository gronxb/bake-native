import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';

/** Intl. */
export const INTL_RULES: readonly FailClosedRuleSpec[] = [
  {
    id: 'intl-unsupported',
    category: 'intl',
    severity: 'error',
    summary: 'Allow only Hermes ICU Intl APIs (or those that `intl` names)',
    why: 'Hermes natively provides only Collator, DateTimeFormat, NumberFormat, and getCanonicalLocales.',
    fix: 'Use one of the supported Intl APIs, name it in `intl` beside `locales` in bake.config.ts, or guard with `typeof Intl.<Name> !== "undefined"`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales'],
  },
];
