export type FailClosedCategory =
  | 'globals'
  | 'global-members'
  | 'dom-elements'
  | 'markup'
  | 'events'
  | 'css'
  | 'intl'
  | 'imports'
  | 'modules'
  | 'workers'
  | 'ui'
  | 'first-screen'
  | 'aot';

export interface FailClosedRuleSpec {
  id: string;
  /** Optional prefix match for parameterized rule families (e.g. `global-`, `css-`, `element-`). */
  prefix?: string;
  category: FailClosedCategory;
  severity: 'error' | 'warning';
  summary: string;
  why: string;
  fix: string;
  docs: string;
  /** Optional dynamic allowlist snapshot pulled from native-support.json for `--explain`. */
  allowlist?: () => string[];
}

export const SUPPORT_DOCS = '/docs/reference/support';
