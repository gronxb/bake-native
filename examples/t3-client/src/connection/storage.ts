// The stores that T3 Code's connection code asks for, over one saved catalog.
// Adapted from T3 Code, apps/mobile/src/connection/storage.ts (MIT, Copyright (c) 2026 T3 Tools Inc.).
import { TokenStore } from '@t3tools/client-runtime/authorization';
import {
  type ConnectionTransientError,
  CredentialStore,
  ProfileStore,
  PullRequestRoutingPermissions,
  makePullRequestRoutingPermissions,
} from '@t3tools/client-runtime/connection';
import * as Catalog from '@t3tools/client-runtime/platform';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { type CatalogStore, makeCatalogStore } from './catalog-store.ts';
import type { Host } from './host.ts';

const { Persistence } = Catalog;
type Operation = Catalog.Persistence.ConnectionPersistenceError['operation'];

const as = (operation: Operation) => (error: ConnectionTransientError) =>
  new Persistence.ConnectionPersistenceError({ operation, message: error.message });

function targetStore(catalog: CatalogStore) {
  const list = <A>(operation: Operation, pick: (document: Catalog.ConnectionCatalogDocument) => A) =>
    catalog.read.pipe(Effect.map(pick), Effect.mapError(as(operation)));
  return Persistence.ConnectionTargetStore.of({
    list: list('list-targets', (document) => document.targets),
    listDisabled: list('list-disabled-targets', (document) => document.disabledEnvironmentIds),
    listRemoved: list('list-targets', (document) => document.removedEnvironmentIds ?? []),
    listPinned: list('list-pinned-targets', (document) => document.pinnedEnvironmentIds),
    listLastConnectedRoutes: list('list-targets', Catalog.lastConnectedRoutesFromCatalog),
  });
}

function registrationStore(catalog: CatalogStore) {
  const change = (operation: Operation, next: Parameters<CatalogStore['update']>[0]) =>
    catalog.update(next).pipe(Effect.mapError(as(operation)));
  return Persistence.ConnectionRegistrationStore.of({
    register: (registration, routes) =>
      change('register-connection', (document) => Catalog.registerConnectionInCatalog(document, registration, routes)),
    setRoutes: (id, routes) =>
      change('set-connection-routes', (document) => Catalog.setRoutesInCatalog(document, id, routes)),
    remove: (id, options) =>
      change('remove-connection', (document) => Catalog.removeConnectionFromCatalog(document, id, options)),
    setEnabled: (id, enabled) =>
      change('set-connection-enabled', (document) => Catalog.setConnectionEnabledInCatalog(document, id, enabled)),
    forgetRemoved: change('remove-connection', Catalog.forgetRemovedConnectionsInCatalog),
    setPinned: (id, pinned) =>
      change('set-connection-pinned', (document) => Catalog.setConnectionPinnedInCatalog(document, id, pinned)),
    setLastConnectedRoute: (id, routeId) =>
      change('set-connection-routes', (document) => Catalog.setLastConnectedRouteInCatalog(document, id, routeId)),
  });
}

function profileStore(catalog: CatalogStore) {
  return ProfileStore.make({
    get: (id) =>
      catalog.read.pipe(
        Effect.map((document) => Option.fromUndefinedOr(document.profiles.find((entry) => entry.connectionId === id))),
      ),
    put: (profile) =>
      catalog.update((document) => ({
        ...document,
        profiles: Catalog.replaceCatalogValue(document.profiles, (entry) => entry.connectionId, profile),
      })),
    remove: (id) =>
      catalog.update((document) => ({
        ...document,
        profiles: Catalog.removeCatalogValue(document.profiles, (entry) => entry.connectionId, id),
      })),
  });
}

function credentialStore(catalog: CatalogStore) {
  return CredentialStore.make({
    get: (id) =>
      catalog.read.pipe(
        Effect.map((document) =>
          Option.fromUndefinedOr(document.credentials.find((entry) => entry.connectionId === id)?.credential),
        ),
      ),
    put: (connectionId, credential) =>
      catalog.update((document) => ({
        ...document,
        credentials: Catalog.replaceCatalogValue(document.credentials, (entry) => entry.connectionId, {
          connectionId,
          credential,
        }),
      })),
    remove: (id) =>
      catalog.update((document) => ({
        ...document,
        credentials: Catalog.removeCatalogValue(document.credentials, (entry) => entry.connectionId, id),
      })),
  });
}

/** Only T3 Connect issues these tokens, and this app leaves T3 Connect out. */
const relayTokenStore = TokenStore.make({
  get: () => Effect.succeedNone,
  put: () => Effect.void,
  remove: () => Effect.void,
});

/** Nothing is kept between starts yet: each start loads threads from the server. */
const emptyCache = Persistence.EnvironmentCacheStore.of({
  loadShell: () => Effect.succeedNone,
  saveShell: () => Effect.void,
  loadThread: () => Effect.succeedNone,
  saveThread: () => Effect.void,
  saveThreadIfNewer: () => Effect.succeed(false),
  removeThread: () => Effect.void,
  loadServerConfig: () => Effect.succeedNone,
  saveServerConfig: () => Effect.void,
  loadVcsRefs: () => Effect.succeedNone,
  saveVcsRefs: () => Effect.void,
  removeVcsRefs: () => Effect.void,
  clearVcsRefs: () => Effect.void,
  clear: () => Effect.void,
});

export const storageLayer = (host: Host) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const catalog = makeCatalogStore(host);
      const routing = yield* makePullRequestRoutingPermissions({
        read: catalog.read.pipe(Effect.map((document) => document.githubRoutingPermissions ?? [])),
        write: (githubRoutingPermissions) => catalog.update((document) => ({ ...document, githubRoutingPermissions })),
      });
      return Context.make(Persistence.ConnectionTargetStore, targetStore(catalog)).pipe(
        Context.add(PullRequestRoutingPermissions, routing),
        Context.add(Persistence.ConnectionRegistrationStore, registrationStore(catalog)),
        Context.add(ProfileStore.ConnectionProfileStore, profileStore(catalog)),
        Context.add(CredentialStore.ConnectionCredentialStore, credentialStore(catalog)),
        Context.add(TokenStore.RemoteDpopAccessTokenStore, relayTokenStore),
        Context.add(Persistence.EnvironmentCacheStore, emptyCache),
      );
    }),
  );
