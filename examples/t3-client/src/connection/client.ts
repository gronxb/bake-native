import { type EnvironmentConnectionPresentation, connectionStatusText } from '@t3tools/client-runtime/connection';
import { ConnectionOnboarding, EnvironmentRegistry } from '@t3tools/client-runtime/connection';
import { onThreadRequestsResolved } from '@t3tools/client-runtime/state/thread-requests';
import { EnvironmentId } from '@t3tools/contracts/baseSchemas';
import { type Composer, createComposer } from './composer.ts';
import { type Requests, createRequests } from './requests.ts';
import { createThreadView, type ThreadView } from './thread-view.ts';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Atom from 'effect/reactivity/Atom';
import * as AtomRegistry from 'effect/reactivity/AtomRegistry';
import { initializeGT } from 'gt-i18n';
import { createAtoms } from '../state/atoms.ts';
import type { Store } from '../state/store.ts';
import { type ThreadSection, threadSections } from '../state/thread-list.ts';
import type { Host } from './host.ts';
import { connectionLayer } from './runtime.ts';

export interface ServerStatus {
  readonly id: string;
  readonly label: string;
  readonly phase: EnvironmentConnectionPresentation['phase'];
  /** The state in words, with the reason when it failed. */
  readonly text: string;
  /** The rows of this server are there, live or from before a lost connection. */
  readonly hasThreads: boolean;
}

export interface Client {
  /** The saved servers; null until they are read. */
  readonly servers: Store<readonly ServerStatus[] | null>;
  readonly threads: Store<readonly ThreadSection[]>;
  /** Pairs with the server of a pairing link; rejects with an error whose message can be shown. */
  pair(pairingUrl: string): Promise<string>;
  removeServer(id: string): Promise<void>;
  /** What is in a thread. It stays loaded while a screen follows it. */
  thread(serverId: string, threadId: string): ThreadView;
  /** Writing into a thread. A draft stays until the app ends. */
  composer(serverId: string, threadId: string): Composer;
  /** What the agent of a thread asks. */
  requests(serverId: string, threadId: string): Requests;
  close(): Promise<void>;
}

const MINUTE = 60_000;

/** The time of day for relative labels, renewed each minute while a screen shows one. */
export const minuteAtom = Atom.make((get) => {
  const tick = () => {
    timer = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
    get.setSelf(Date.now());
  };
  let timer = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
  get.addFinalizer(() => clearTimeout(timer));
  return Date.now();
});

export async function startClient(host: Host): Promise<Client> {
  // T3 Code's messages are written with this library, which must be set up first. English only.
  await initializeGT({ defaultLocale: 'en' });
  const runtime = ManagedRuntime.make(connectionLayer(host));
  const services = await runtime.context();
  const atoms = createAtoms(Atom.runtime(Layer.succeedContext(services)));
  const registry = AtomRegistry.make();

  const store = <A>(atom: Atom.Atom<A>): Store<A> => ({
    get: () => registry.get(atom),
    subscribe: (listener) => registry.subscribe(atom, listener),
  });

  const serversAtom = Atom.make((get): readonly ServerStatus[] | null => {
    if (!get(atoms.catalog.catalogValueAtom).isReady) return null;
    return [...get(atoms.presentation.presentationsAtom)].map(([id, { entry, connection }]) => ({
      id,
      label: entry.target.label,
      phase: connection.phase,
      text: connectionStatusText(connection),
      hasThreads: get(atoms.shell.hasSnapshotAtom(id)),
    }));
  });
  const threadsAtom = Atom.make((get) =>
    threadSections(get(atoms.threads.visibleThreadShellsAtom), get(atoms.projects.projectsAtom), get(minuteAtom)),
  );

  const parts = { atoms, runtime, registry, store };
  /** Makes one of these for each thread, the first time it is asked for. */
  const perThread = <A>(make: (serverId: string, threadId: string) => A) => {
    const made = new Map<string, A>();
    return {
      get(serverId: string, threadId: string): A {
        const key = `${serverId}:${threadId}`;
        const known = made.get(key) ?? make(serverId, threadId);
        made.set(key, known);
        return known;
      },
      forget(serverId: string) {
        for (const key of made.keys()) if (key.startsWith(`${serverId}:`)) made.delete(key);
      },
    };
  };
  const views = perThread((serverId, threadId) => createThreadView(parts, serverId, threadId));
  const composers = perThread((serverId, threadId) => createComposer(parts, serverId, threadId));
  const requests = perThread((serverId, threadId) =>
    createRequests(parts, serverId, threadId, (words) => composers.get(serverId, threadId).keep(words)),
  );
  // Also when another device or the end of the work closed them.
  const stopFollowing = onThreadRequestsResolved(({ environmentId, threadId, unansweredRequestIds }) =>
    requests.get(environmentId, threadId).closed(unansweredRequestIds),
  );

  return {
    thread: views.get,
    composer: composers.get,
    requests: requests.get,
    servers: store(serversAtom),
    threads: store(threadsAtom),
    pair: (pairingUrl) =>
      runtime.runPromise(
        Effect.flatMap(ConnectionOnboarding.ConnectionOnboarding, (onboarding) =>
          onboarding.registerPairing({ pairingUrl }),
        ),
      ),
    async removeServer(id) {
      await runtime.runPromise(
        Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (servers) => servers.remove(EnvironmentId.make(id))),
      );
      views.forget(id);
      composers.forget(id);
      requests.forget(id);
    },
    async close() {
      stopFollowing();
      registry.dispose();
      await runtime.dispose();
    },
  };
}
