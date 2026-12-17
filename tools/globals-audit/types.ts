export type GlobalCategory = 'ecmascript' | 'web-standard' | 'engine-internal' | 'framework-internal';

export type WebDomain =
  | 'timers'
  | 'encoding-url'
  | 'network-files'
  | 'events'
  | 'console-performance'
  | 'error-crypto-worker'
  | 'ui-dialogs-viewport'
  | 'env-aliases'
  | 'dom-geometry'
  | 'other';

export type DecisionStatus = 'supported' | 'planned' | 'wontfix' | 'unclassified';

export type DecisionPriority = 'p0' | 'p1' | 'p2';

export interface SubKeyInfo {
  own: string[];
  proto: string[];
}

export interface GlobalDescriptorEntry {
  type: string;
  ctor: string | null;
  sameAsGlobal?: boolean;
  enumerable: boolean | null;
  writable: boolean | null;
  configurable: boolean | null;
  accessor: boolean;
  subKeys?: SubKeyInfo | null;
}

export interface RuntimeSnapshot {
  label: string;
  hermesVersion: Record<string, unknown> | null;
  count: number;
  ownNames: string[];
  ownSymbols: string[];
  protoChain: Array<{ ctor: string | null; ownNames: string[] }>;
  entries: Record<string, GlobalDescriptorEntry>;
}

export interface RnBaselineDump {
  format: 1;
  runtime: 'react-native';
  rnVersion: string | null;
  platform: 'ios' | 'android';
  capturedAt: string;
  before: RuntimeSnapshot;
  afterSetupEnv: RuntimeSnapshot;
  afterMount: RuntimeSnapshot;
}

export interface BakeLatestDump {
  format: 1;
  runtime: 'bakenative';
  platform: string;
  capturedAt: string;
  bare: RuntimeSnapshot;
  minimal: RuntimeSnapshot;
  full: RuntimeSnapshot;
}

export interface DecisionRecord {
  status: DecisionStatus;
  priority?: DecisionPriority;
  note?: string;
  instead?: string;
}

export interface DecisionsFile {
  $comment?: string;
  format: 1;
  globals: Record<string, DecisionRecord>;
  members: Record<string, Record<string, DecisionRecord>>;
}

export interface NativeSupportGlobalsSpec {
  hermes: string[];
  hermesInternal: string[];
  console: string[];
  runtime: string[];
  bundles: Record<string, string[]>;
  crypto: string[];
  members?: Record<string, string[]>;
  memberUnsupported?: Record<string, { why?: string; instead?: string }>;
  runtimePrefixes?: string[];
  intl?: { targets?: string[]; note?: string };
  unsupported: Record<string, { why?: string; instead?: string | Record<string, string> }>;
}

export interface ClassifiedRuntime {
  total: number;
  ecmascript: string[];
  webStandard: string[];
  engineInternal: string[];
  frameworkInternal: string[];
}

export type BakeLayer = 'bare' | 'minimal' | 'on-demand' | 'canvas-only' | 'absent';

export type BakeProvider = 'hermes' | 'bake-jsi' | 'bake-jsi+js' | 'bake-js' | 'canvas-only' | 'absent';

export type SpecCoverage = 'engine' | 'partial' | 'full' | 'unverified' | 'absent';

export interface BakeImplementationMeta {
  provider: 'hermes' | 'bake-jsi' | 'bake-jsi+js' | 'bake-js';
  specCoverage: 'engine' | 'partial' | 'full';
  sources: string[];
  specNotes: string | null;
}

export interface GlobalAuditRow {
  name: string;
  category: 'ecmascript' | 'web-standard';
  domain: WebDomain | 'ecmascript';
  inRn: boolean;
  rnStage: 'native' | 'setup-env' | 'mount' | 'absent';
  inBake: boolean;
  bakeLayer: BakeLayer;
  bakeProvider: BakeProvider;
  specCoverage: SpecCoverage;
  implementationSources: string[];
  specNotes: string | null;
  inNativeSupport: 'allowed' | 'hermesInternal' | 'unsupported' | 'unlisted';
  decision: DecisionStatus;
  priority: DecisionPriority | null;
  note: string | null;
  instead: string | null;
  readyToGraduate: boolean;
}

export interface MemberAuditRow {
  object: string;
  member: string;
  inRn: boolean;
  inBake: boolean;
  inNativeSupport: 'allowed' | 'unsupported' | 'unlisted';
  decision: DecisionStatus;
  priority: DecisionPriority | null;
  note: string | null;
  readyToGraduate: boolean;
}

export interface ApiSurfaceAuditRow {
  api: string;
  kind: 'singleton' | 'constructor';
  expectedStaticCount: number;
  presentStaticCount: number;
  expectedProtoCount: number;
  presentProtoCount: number;
  trackedUnsupported: string[];
  missingUntracked: string[];
  extraLive: string[];
}

export interface SurfaceAuditReport {
  auditedApiCount: number;
  untrackedMissingCount: number;
  unsupportedNowLiveCount: number;
  apis: ApiSurfaceAuditRow[];
}

export interface DriftIssue {
  id:
    | 'declared-console-missing-at-runtime'
    | 'declared-global-missing-at-runtime'
    | 'ecmascript-classified-as-internal'
    | 'unsupported-global-leaked-at-runtime'
    | 'supported-decision-missing-at-runtime'
    | 'planned-already-live'
    | 'custom-global-missing-spec-metadata'
    | 'untracked-missing-api-member'
    | 'unsupported-member-now-live';
  target: string;
  message: string;
}

export interface AuditSummary {
  rnTotal: number;
  rnEcmascript: number;
  rnWebStandard: number;
  rnEngineInternal: number;
  rnFrameworkInternal: number;
  bakeTotal: number;
  bakeEcmascript: number;
  bakeWebStandard: number;
  bakeEngineInternal: number;
  bakeFrameworkInternal: number;
  bakeHermesBuiltin: number;
  bakeJsiImplemented: number;
  bakeJsiAndJsImplemented: number;
  bakeJsImplemented: number;
  bakePartialSpec: number;
  standardUnionTotal: number;
  ecmascriptSupported: number;
  ecmascriptTotal: number;
  webSupported: number;
  webPlanned: number;
  webWontfix: number;
  webUnclassified: number;
  webTotal: number;
  memberSupported: number;
  memberPlanned: number;
  memberTotal: number;
  driftCount: number;
}

export interface AuditReport {
  format: 1;
  generatedAt: string;
  rnMeta: {
    rnVersion: string | null;
    platform: string;
    capturedAt: string;
    hermesVersion: Record<string, unknown> | null;
  } | null;
  bakeMeta: {
    platform: string;
    capturedAt: string;
    hermesVersion: Record<string, unknown> | null;
  };
  summary: AuditSummary;
  rnClassified: ClassifiedRuntime | null;
  bakeClassified: ClassifiedRuntime;
  ecmascriptRows: GlobalAuditRow[];
  webRows: GlobalAuditRow[];
  memberRows: MemberAuditRow[];
  surfaceAudit?: SurfaceAuditReport;
  drifts: DriftIssue[];
  compileTimeRewrites: Array<{ api: string; backing: string; note: string }>;
}
