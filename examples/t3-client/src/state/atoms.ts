// The parts of T3 Code's shared state this app uses, joined the way its phone app joins them.
// Follows T3 Code, apps/mobile/src/state/{shell,server,session,projects,presentation,threads}.ts
// (MIT, Copyright (c) 2026 T3 Tools Inc.).
import { createEnvironmentCatalogAtoms } from '@t3tools/client-runtime/state/connections';
import { createEnvironmentPresentationAtoms } from '@t3tools/client-runtime/state/presentation';
import { createEnvironmentProjectAtoms } from '@t3tools/client-runtime/state/projects';
import { createServerEnvironmentAtoms } from '@t3tools/client-runtime/state/server';
import { createEnvironmentSessionAtoms } from '@t3tools/client-runtime/state/session';
import { createEnvironmentShellAtoms, createEnvironmentSnapshotAtom } from '@t3tools/client-runtime/state/shell';
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  createThreadEnvironmentAtoms,
  createThreadFamilyAtoms,
} from '@t3tools/client-runtime/state/threads';
import type * as Layer from 'effect/Layer';
import type * as Atom from 'effect/reactivity/Atom';
import type { connectionLayer } from '../connection/runtime.ts';

export type ConnectionLayer = ReturnType<typeof connectionLayer>;
export type AtomRuntime = Atom.AtomRuntime<Layer.Success<ConnectionLayer>, Layer.Error<ConnectionLayer>>;

export function createAtoms(runtime: AtomRuntime) {
  const catalog = createEnvironmentCatalogAtoms(runtime);
  const session = createEnvironmentSessionAtoms(runtime);
  const servers = createServerEnvironmentAtoms(runtime, {
    initialConfigValueAtom: session.initialConfigValueAtom,
    omitRefreshedProviders: true,
  });
  const presentation = createEnvironmentPresentationAtoms({
    catalogValueAtom: catalog.catalogValueAtom,
    stateAtom: catalog.stateAtom,
    serverConfigValueAtom: servers.configValueAtom,
  });
  const shell = createEnvironmentShellAtoms(runtime);
  const projects = createEnvironmentProjectAtoms({
    catalogValueAtom: catalog.catalogValueAtom,
    snapshotAtom: createEnvironmentSnapshotAtom(shell.stateAtom),
    serverConfigValueAtom: servers.configValueAtom,
  });
  const families = createThreadFamilyAtoms(runtime, shell.stateAtom);
  const commands = createThreadEnvironmentAtoms(runtime, families.snapshotAtom, shell.commandHistoryAtom);
  const threads = createEnvironmentThreadShellAtoms({
    catalogValueAtom: catalog.catalogValueAtom,
    connectionPhaseAtom: presentation.connectionPhaseAtom,
    snapshotAtom: commands.snapshotAtom,
    shellStateAtom: shell.stateValueAtom,
    threadFamilyAtom: families.familyAtom,
    hiddenThreadTagsAtom: servers.hiddenThreadTagsAtom,
    threadGroupsEnabledAtom: servers.threadGroupsEnabledAtom,
  });
  const threadState = createEnvironmentThreadStateAtoms(runtime);
  const details = createEnvironmentThreadDetailAtoms(threadState.stateAtom);
  return { catalog, servers, presentation, shell, projects, commands, threads, threadState, details };
}

export type Atoms = ReturnType<typeof createAtoms>;
