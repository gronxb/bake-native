export interface ResolveFrontendDirOptions {
  overrideDir?: string;
  packageDir?: string;
  cacheDir?: string;
  homeDir?: string;
  version?: string;
  env?: NodeJS.ProcessEnv;
}

export declare function getPackageFrontendDir(): string;
export declare function getUserCacheFrontendDir(options?: { homeDir?: string; version?: string }): string;
export declare function isValidFrontendDir(dir: string | null | undefined): boolean;
export declare function resolveFrontendDir(options?: ResolveFrontendDirOptions): string | null;
export declare function resolveFrontendAsset(frontendDir: string, relativeUrlPath: string): string | null;
export declare function mimeTypeForPath(filePath: string): string;
