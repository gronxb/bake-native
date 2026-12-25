// What T3 Code's connection code asks from the platform besides storage: the network, wake-ups,
// who we are, and an answer for the parts this app leaves out (SSH and T3 Connect).
import { ConnectionBlockedError, Connectivity, Wakeups } from '@t3tools/client-runtime/connection';
import { ClientCapabilities, PlatformConnectionSource } from '@t3tools/client-runtime/platform';
import { ManagedRelay } from '@t3tools/client-runtime/relay';
import { RelayMobileClientId } from '@t3tools/contracts/relay';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import type { Host } from './host.ts';
import { wakeupAfter } from './wakeup.ts';

const events = <A>(subscribe: (emit: (value: A) => void) => () => void) =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => subscribe((value) => Queue.offerUnsafe(queue, value))),
      (unsubscribe) => Effect.sync(unsubscribe),
    ).pipe(Effect.asVoid),
  );

const status = (isConnected: boolean) => (isConnected ? ('online' as const) : ('offline' as const));

const connectivityLayer = (host: Host) =>
  Connectivity.layer({
    status: Effect.tryPromise(() => host.network.isConnected()).pipe(
      Effect.map(status),
      Effect.orElseSucceed(() => 'unknown' as const),
    ),
    changes: events<boolean>((emit) => host.network.onChange(emit)).pipe(Stream.map(status)),
  });

const wakeupsLayer = (host: Host) =>
  Wakeups.layer({
    changes: Stream.merge(
      events<Wakeups.ConnectionWakeup>((emit) => {
        let backgroundedAt = host.lifecycle.current() === 'background' ? Date.now() : null;
        return host.lifecycle.onChange((state) => {
          if (state === 'background') backgroundedAt = Date.now();
          if (state !== 'active') return;
          const wakeup = wakeupAfter(backgroundedAt, Date.now());
          backgroundedAt = null;
          if (wakeup !== null) emit(wakeup);
        });
      }),
      events<boolean>((emit) => host.network.onChange(emit)).pipe(Stream.map(() => 'network-changed' as const)),
    ),
  });

const leftOut = (what: string) =>
  new ConnectionBlockedError({ reason: 'unsupported', detail: `This app does not support ${what}.` });

const capabilitiesLayer = (host: Host) =>
  Layer.succeedContext(
    Context.make(
      ClientCapabilities.CloudSession,
      ClientCapabilities.CloudSession.of({
        identity: Effect.succeedNone,
        clerkToken: Effect.fail(leftOut('T3 Connect')),
      }),
    ).pipe(
      Context.add(
        ClientCapabilities.PrimaryEnvironmentAuth,
        ClientCapabilities.PrimaryEnvironmentAuth.of({ bearerToken: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.RelayDeviceIdentity,
        ClientCapabilities.RelayDeviceIdentity.of({ deviceId: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.ClientPresentation,
        ClientCapabilities.ClientPresentation.of({
          metadata: {
            label: 'Thread Desk',
            deviceType: host.client.deviceType,
            ...(host.client.os === null ? {} : { os: host.client.os }),
          },
        }),
      ),
      Context.add(
        ClientCapabilities.SshEnvironmentGateway,
        ClientCapabilities.SshEnvironmentGateway.of({
          provision: () => Effect.fail(leftOut('SSH servers')),
          prepare: () => Effect.fail(leftOut('SSH servers')),
          disconnect: () => Effect.void,
        }),
      ),
      Context.add(
        PlatformConnectionSource.PlatformConnectionSource,
        PlatformConnectionSource.PlatformConnectionSource.of({ registrations: Stream.empty }),
      ),
    ),
  );

/** T3 Connect needs a signing key. The connection code asks for a signer, so this one refuses. */
const signerLayer = Layer.succeed(
  ManagedRelay.ManagedRelayDpopSigner,
  ManagedRelay.ManagedRelayDpopSigner.of({
    thumbprint: Effect.fail(
      new ManagedRelay.ManagedRelayDpopKeyLoadError({ keyStore: 'expo-secure-store', cause: leftOut('T3 Connect') }),
    ),
    createProof: ({ method, url }) =>
      Effect.fail(new ManagedRelay.ManagedRelayDpopProofCreationError({ method, url, cause: leftOut('T3 Connect') })),
  }),
);

/** The address is reserved for "never resolves"; nothing calls it without a T3 Connect session. */
export const relayLayer = ManagedRelay.layer({
  relayUrl: 'http://relay.invalid',
  clientId: RelayMobileClientId,
}).pipe(Layer.provideMerge(signerLayer));

export const platformLayer = (host: Host) =>
  Layer.mergeAll(connectivityLayer(host), wakeupsLayer(host), capabilitiesLayer(host));
