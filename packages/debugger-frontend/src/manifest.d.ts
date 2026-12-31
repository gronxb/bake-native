export interface UpstreamSourceSpec {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly url: string;
  readonly integrity: string;
  readonly stripPrefix: string;
  readonly excludedPrefixes: readonly string[];
  readonly cuts?: readonly { readonly file: string; readonly what: string; readonly code: string }[];
  readonly unresolvedLinks?: readonly string[];
  readonly defaultEntrypoint: string;
  readonly entrypoints: readonly string[];
}

export declare const UPSTREAM_SOURCE: UpstreamSourceSpec;
export declare const CACHE_MARKER: string;
