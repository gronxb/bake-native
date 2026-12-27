import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';

/** Modules & Permissions. */
export const MODULE_RULES: readonly FailClosedRuleSpec[] = [
  {
    id: 'host-emit',
    category: 'modules',
    severity: 'error',
    summary: 'Disallow removed host.emit() API',
    why: 'JS-to-native calls now go through typed native modules registered on the host.',
    fix: 'Call `native.<Module>.<method>(...)` instead.',
    docs: '/docs/guides/native-modules',
  },
  {
    id: 'permission-missing',
    category: 'modules',
    severity: 'error',
    summary: 'Require bake.config.ts to declare every @permission of the modules and views in the app',
    why: 'iOS Info.plist usage descriptions and Android manifest permissions must be declared explicitly before packaging, because an update cannot add them.',
    fix: 'Add `permissions: { <name>: "Reason..." }` to `bake.config.ts`, or `<name>: false` for a part the app does not use.',
    docs: '/docs/guides/native-modules',
  },
];
