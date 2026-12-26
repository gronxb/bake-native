import { errorDisplayMessage } from '@t3tools/client-runtime/errors';

/** Why something failed, in words for the person. */
export const words = (error: unknown) =>
  errorDisplayMessage(error) ?? (error instanceof Error ? error.message : String(error));
