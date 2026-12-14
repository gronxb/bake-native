import type { UpstreamSourceSpec } from './manifest.js';
import type { ResolveFrontendDirOptions } from './paths.js';

export interface HydrateFrontendOptions {
  source?: UpstreamSourceSpec;
  force?: boolean;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface HydrateFrontendResult {
  dir: string;
  cached: boolean;
  fileCount: number;
}

export interface EnsureFrontendDirOptions extends ResolveFrontendDirOptions, HydrateFrontendOptions {
  autoDownload?: boolean;
}

export declare function verifySha512Integrity(buffer: Buffer | Uint8Array, expectedIntegrity: string): boolean;
export declare function hasMatchingMarker(targetDir: string, source?: UpstreamSourceSpec): boolean;
export declare function hydrateFrontend(
  targetDir: string,
  options?: HydrateFrontendOptions,
): Promise<HydrateFrontendResult>;
export declare function ensureFrontendDir(options?: EnsureFrontendDirOptions): Promise<string | null>;
