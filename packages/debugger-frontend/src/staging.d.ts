import type { UpstreamSourceSpec } from './manifest.js';

export interface FrontendEntry {
  relPath: string;
  data: Buffer;
}

export type StagingRules = Pick<UpstreamSourceSpec, 'excludedPrefixes' | 'cuts' | 'unresolvedLinks'>;

export declare function linksOf(relPath: string, text: string): string[];
export declare function unresolvedLinks(entries: readonly FrontendEntry[]): { from: string; to: string }[];
export declare function stageEntries(
  entries: readonly FrontendEntry[],
  source: StagingRules & Pick<UpstreamSourceSpec, 'version'>,
): FrontendEntry[];
export declare function stagingId(rules: StagingRules): string;
