import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';

/** Intl. */
export const INTL_RULES: readonly FailClosedRuleSpec[] = [
  {
    id: 'intl-unsupported',
    category: 'intl',
    severity: 'error',
    summary: 'Allow only Hermes ICU Intl APIs (or declared FormatJS extensions)',
    why: 'Hermes natively provides only Collator, DateTimeFormat, NumberFormat, and getCanonicalLocales.',
    fix: 'Use one of the supported Intl APIs, declare `locales` in bake.config.ts for FormatJS extensions, or guard with `typeof Intl.<Name> !== "undefined"`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales'],
  },
];
