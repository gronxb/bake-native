import * as Connection from '@t3tools/client-runtime/connection';
import * as Effect from 'effect/Effect';
export const start = () => Effect.runPromise(Effect.succeed(Object.keys(Connection).length));
