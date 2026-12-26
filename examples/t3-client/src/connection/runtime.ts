// Puts T3 Code's connection and state code together for one app.
// Follows T3 Code, apps/mobile/src/connection/runtime.ts (MIT, Copyright (c) 2026 T3 Tools Inc.).
import { Connection } from '@t3tools/client-runtime/connection';
import { ClientCapabilities } from '@t3tools/client-runtime/platform';
import { layerRemoteHttpClient } from '@t3tools/client-runtime/rpc';
import * as ClientState from '@t3tools/client-runtime/state/client-state';
import { PullRequestDiffLoader } from '@t3tools/client-runtime/state/pull-requests';
import { ShellSnapshotLoader } from '@t3tools/client-runtime/state/shell';
import { BoundedThreadSnapshotLoader, ThreadHistoryController } from '@t3tools/client-runtime/state/threads';
import * as Layer from 'effect/Layer';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Socket from 'effect/socket/Socket';
import type { Host } from './host.ts';
import { platformLayer, relayLayer } from './platform.ts';
import { storageLayer } from './storage.ts';

const loadersLayer = Layer.mergeAll(
  PullRequestDiffLoader.layer,
  BoundedThreadSnapshotLoader.layer,
  ShellSnapshotLoader.layer,
  ThreadHistoryController.layer,
  Layer.succeed(ClientCapabilities.TimelineHistoryGaps, false),
);

export function connectionLayer(host: Host, fetcher: typeof fetch = fetch) {
  const network = Layer.merge(relayLayer, Socket.layerWebSocketConstructorGlobal).pipe(
    Layer.provideMerge(layerRemoteHttpClient(fetcher)),
    Layer.provideMerge(SecureRandom.layerWebCrypto),
  );
  const device = Layer.mergeAll(platformLayer(host), storageLayer(host)).pipe(Layer.provideMerge(network));
  return ClientState.layer().pipe(
    Layer.provideMerge(loadersLayer),
    Layer.provideMerge(Connection.layerWithOptions({ routeOrder: 'saved' })),
    Layer.provideMerge(device),
  );
}
