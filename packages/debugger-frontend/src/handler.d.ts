import type { IncomingMessage, ServerResponse } from 'node:http';

export interface BuildDevToolsHttpUrlOptions {
  baseUrl: string;
  wsUrl: string;
  entrypoint?: string;
  mountPath?: string;
  params?: Record<string, string | number | boolean | undefined>;
}

export interface DebuggerFrontendHandlerOptions {
  mountPath?: string;
  defaultEntrypoint?: string;
  frontendDir?: string | null;
  getFrontendDir?: () => string | null;
  /** Optional JS served at `<mountPath>/embedder-static/embedderScript.js`. */
  embedderScript?: string | (() => string);
}

export type DebuggerFrontendRequestHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  search?: string,
) => boolean;

export declare function buildDevToolsHttpUrl(options: BuildDevToolsHttpUrlOptions): string;
export declare function createDebuggerFrontendHandler(
  options?: DebuggerFrontendHandlerOptions,
): DebuggerFrontendRequestHandler;
