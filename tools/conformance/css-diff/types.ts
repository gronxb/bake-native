export interface CssDiffDomNode {
  tag: string;
  text?: string;
  id?: string;
  classes?: string[];
  attrs?: Record<string, string>;
  style?: Record<string, string>;
  key?: string;
  children?: CssDiffDomNode[];
}

export interface CssDiffCase {
  id: string;
  category: string;
  css: string;
  tree: CssDiffDomNode;
  targetKey?: string;
  properties: string[];
  viewport?: [number, number];
  colorScheme?: 'light' | 'dark';
  /** When true, `bake-css-lint` is expected to accept this CSS cleanly (fail-closed consistency). */
  expectInProfile?: boolean;
}

export interface BakeCssDiagnostic {
  id: string;
  kind: string;
  message: string;
}

export interface BakeCssProbeResult {
  id: string;
  lintDiagnostics: BakeCssDiagnostic[];
  computed: Record<string, string>;
}

export interface PropertyDiff {
  property: string;
  chromium: string;
  bakeCss: string;
}

export interface CssDiffOutcome {
  id: string;
  category: string;
  passed: boolean;
  lintDiagnostics: BakeCssDiagnostic[];
  diffs: PropertyDiff[];
  profileError?: string;
}

export interface ChromiumXfailEntry {
  id: string;
  phase: string;
  reason: string;
}

export interface ChromiumDiffAudit {
  ok: boolean;
  total: number;
  passed: number;
  expectedFailures: number;
  unexpectedFailures: CssDiffOutcome[];
  staleXfails: ChromiumXfailEntry[];
  missingXfails: ChromiumXfailEntry[];
}
