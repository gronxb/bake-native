export interface UpstreamSourceSpec {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly url: string;
  readonly integrity: string;
  readonly stripPrefix: string;
  readonly excludedPrefixes: readonly string[];
  readonly defaultEntrypoint: string;
  readonly entrypoints: readonly string[];
}

export declare const UPSTREAM_SOURCE: UpstreamSourceSpec;
export declare const CACHE_MARKER: string;
