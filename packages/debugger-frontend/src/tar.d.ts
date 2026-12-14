export interface TarEntry {
  path: string;
  data: Buffer;
}

export interface ExtractedEntry {
  relPath: string;
  data: Buffer;
}

export interface ExtractTarGzOptions {
  stripPrefix?: string;
  excludedPrefixes?: readonly string[];
  maxBytes?: number;
  maxEntries?: number;
}

export declare function sanitizeArchiveEntryPath(rawPath: string): string | null;
export declare function parseTar(tarBuffer: Buffer | Uint8Array): Generator<TarEntry>;
export declare function extractTarGzEntries(
  gzipBuffer: Buffer | Uint8Array,
  options?: ExtractTarGzOptions,
): ExtractedEntry[];
