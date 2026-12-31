// Settings hold the saved servers and credential IDs. Each credential lives in the secure store.
import { ConnectionTransientError } from '@t3tools/client-runtime/connection';
import {
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  StoredConnectionCredential,
} from '@t3tools/client-runtime/platform';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import type { Host } from './host.ts';

export const CATALOG_KEY = 'connections.v1';
export const credentialKey = (connectionId: string) => `credential.${connectionId}`;

const StoredCatalog = Schema.fromJsonString(
  Schema.Struct({
    document: ConnectionCatalogDocument,
    credentialIds: Schema.Array(Schema.String),
    pendingDeletes: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);
const StoredCredential = Schema.fromJsonString(StoredConnectionCredential);
const decodeCatalog = Schema.decodeEffect(StoredCatalog);
const encodeCatalog = Schema.encodeEffect(StoredCatalog);
const decodeCredential = Schema.decodeEffect(StoredCredential);
const encodeCredential = Schema.encodeEffect(StoredCredential);

export interface CatalogStore {
  readonly read: Effect.Effect<ConnectionCatalogDocument, ConnectionTransientError>;
  readonly update: (
    change: (document: ConnectionCatalogDocument) => ConnectionCatalogDocument,
  ) => Effect.Effect<void, ConnectionTransientError>;
}

const failure = (what: string) => (cause: unknown) =>
  new ConnectionTransientError({
    reason: 'remote-unavailable',
    detail: `Could not ${what} the saved servers: ${String(cause)}`,
  });

export function makeCatalogStore(host: Pick<Host, 'settings' | 'secrets'>): CatalogStore {
  const lock = Semaphore.makeUnsafe(1);
  let current: ConnectionCatalogDocument | null = null;

  const write = (catalog: typeof StoredCatalog.Type) =>
    Effect.gen(function* () {
      const raw = yield* encodeCatalog(catalog).pipe(Effect.mapError(failure('write')));
      yield* Effect.try({ try: () => host.settings.set(CATALOG_KEY, raw), catch: failure('save') });
    });

  const finishDeletes = (catalog: typeof StoredCatalog.Type) =>
    Effect.gen(function* () {
      if (!catalog.pendingDeletes?.length) return;
      for (const id of catalog.pendingDeletes) {
        yield* Effect.tryPromise({ try: () => host.secrets.delete(credentialKey(id)), catch: failure('delete') });
      }
      yield* write({ document: catalog.document, credentialIds: catalog.credentialIds });
    });

  const load = Effect.gen(function* () {
    if (current !== null) return current;
    const raw = yield* Effect.try({ try: () => host.settings.get(CATALOG_KEY), catch: failure('load') });
    if (raw === null) return (current = EMPTY_CONNECTION_CATALOG_DOCUMENT);
    const catalog = yield* decodeCatalog(raw).pipe(Effect.mapError(failure('read')));
    yield* finishDeletes(catalog);
    const { document, credentialIds } = catalog;
    const credentials: StoredConnectionCredential[] = [];
    for (const id of credentialIds) {
      const secret = yield* Effect.tryPromise({
        try: () => host.secrets.get(credentialKey(id)),
        catch: failure('load'),
      });
      if (secret !== null) credentials.push(yield* decodeCredential(secret).pipe(Effect.mapError(failure('read'))));
    }
    return (current = { ...document, credentials });
  });

  const save = (previous: ConnectionCatalogDocument, next: ConnectionCatalogDocument) =>
    Effect.gen(function* () {
      const before = new Map(previous.credentials.map((entry) => [entry.connectionId, entry]));
      // Secrets first: a catalog that names a credential must be able to find it.
      for (const entry of next.credentials) {
        if (before.get(entry.connectionId) === entry) continue;
        const secret = yield* encodeCredential(entry).pipe(Effect.mapError(failure('write')));
        yield* Effect.tryPromise({
          try: () => host.secrets.set(credentialKey(entry.connectionId), secret),
          catch: failure('save'),
        });
      }
      const credentialIds = next.credentials.map((entry) => entry.connectionId);
      const kept = new Set(credentialIds);
      const pendingDeletes = [...before.keys()].filter((id) => !kept.has(id));
      const catalog = { document: { ...next, credentials: [] }, credentialIds, pendingDeletes };
      // Persist removed IDs separately so a failed deletion is retried on the next read or restart.
      yield* write(catalog);
      current = null;
      yield* finishDeletes(catalog);
      current = next;
    });

  return {
    read: lock.withPermits(1)(load),
    update: (change) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const previous = yield* load;
          yield* save(previous, change(previous));
        }),
      ),
  };
}
