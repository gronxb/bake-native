import { ConnectionOnboarding, EnvironmentRegistry } from '@t3tools/client-runtime/connection';
import * as Effect from 'effect/Effect';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { initializeGT } from 'gt-i18n';
import type { Host } from './host.ts';
import { connectionLayer } from './runtime.ts';

export interface ServerStatus {
  readonly id: string;
  readonly label: string;
  readonly phase: string;
}

export interface Client {
  /** Pairs with the server of a pairing link; rejects with an error whose message can be shown. */
  pair(pairingUrl: string): Promise<string>;
  /** Calls the listener with every saved server now and after each change. */
  onServers(listener: (servers: readonly ServerStatus[]) => void): () => void;
  close(): Promise<void>;
}

export async function startClient(host: Host): Promise<Client> {
  // T3 Code's messages are written with this library, which must be set up first. English only.
  await initializeGT({ defaultLocale: 'en' });
  const runtime = ManagedRuntime.make(connectionLayer(host));
  const registry = await runtime.runPromise(EnvironmentRegistry.EnvironmentRegistry);

  const servers = SubscriptionRef.changes(registry.entries).pipe(
    Stream.switchMap((entries) => {
      const statuses = [...entries].map(([id, entry]) =>
        registry
          .stateChanges(id)
          .pipe(Stream.map((state): ServerStatus => ({ id, label: entry.target.label, phase: state.phase }))),
      );
      return statuses.length === 0 ? Stream.succeed<ServerStatus[]>([]) : Stream.zipLatestAll(...statuses);
    }),
  );

  return {
    pair: (pairingUrl) =>
      runtime.runPromise(
        Effect.flatMap(ConnectionOnboarding.ConnectionOnboarding, (onboarding) =>
          onboarding.registerPairing({ pairingUrl }),
        ),
      ),
    onServers(listener) {
      const stop = new AbortController();
      runtime
        .runPromise(
          Stream.runForEach(servers, (value) => Effect.sync(() => listener(value))),
          { signal: stop.signal },
        )
        .catch((error: unknown) => {
          if (!stop.signal.aborted) console.error('The server list stopped', error);
        });
      return () => stop.abort();
    },
    close: () => runtime.dispose(),
  };
}
