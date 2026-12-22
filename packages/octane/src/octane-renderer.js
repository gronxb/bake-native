// Side-effect-free Octane native renderer adapter shared by `@bake-native/octane/renderer` and
// `@bake-native/octane/test`.
import {
  createContext,
  createUniversalRoot,
  defineUniversalComponent,
  universalComponent,
  universalContext,
  universalHostTemplates,
} from 'octane/universal/native';
import { documentRoot, mountRootLifetime, runCleanups } from '@bake-native/core/host';
import { rootContext } from './root-context.js';

export const octaneRenderer = {
  reservedRootProps: ['then', 'toJSON', 'constructor', '$$typeof'],
  isInactiveListenerError: (e) => String(e?.message).includes('inactive universal event listener'),
  createRoot(driver, options) {
    const directEnabled = typeof __BAKE_DIRECT__ !== 'undefined' && __BAKE_DIRECT__;
    const hostTemplates = typeof __BAKE_HOST_TEMPLATES__ !== 'undefined' && __BAKE_HOST_TEMPLATES__;
    const mutableBatches = Boolean(driver.signal);
    const mutations = driver.signal?.createHostMutations(directEnabled);
    // Octane queues passive destroys before running layout destroys. Hold only
    // work scheduled during unmount and drain it after the layout phase.
    // The host frees Hermes without another microtask checkpoint.
    let teardown;
    const schedule = options?.scheduleMicrotask ?? queueMicrotask;
    const root = createUniversalRoot(
      {},
      {
        ...driver,
        // Template programs: fresh intrinsic subtrees arrive as `mount-template*` commands carrying the
        // compiler's static host plan as an immutable program plus per-instance slot values, with
        // contiguous host and listener ids (HostTree.swift expands them).
        capabilities: hostTemplates
          ? {
              text: 'host',
              visibility: true,
              mutableBatches,
              templateMount: true,
              stableStaticHostProps: true,
              collapsedTemplateMount: true,
              templateProgramMount: true,
              templateProgramRuns: true,
              templateProgramStructuredValues: true,
            }
          : { text: 'host', visibility: true, mutableBatches },
        templates: hostTemplates ? universalHostTemplates : undefined,
        // In-process hosts mutate live handles directly via driver.mutations (Octane's in-process
        // mutation contract requires driver.updates to be undefined), skipping command/batch
        // allocation and Object.freeze.
        updates: mutations ? undefined : driver.updates,
        mutations,
      },
      {
        ...options,
        scheduleMicrotask(task) {
          if (teardown) teardown.push(task);
          else schedule(task);
        },
      },
    );
    const lifetime = mountRootLifetime();
    // Only shared realms need a provider. Keep the single-root app's
    // component plan intact so the first tap can resume without hydration.
    const EmbeddedRoot =
      lifetime === documentRoot()
        ? null
        : defineUniversalComponent('native', ({ App, props }) =>
            universalContext(rootContext(createContext), lifetime, () => universalComponent('native', App, props)),
          );
    const bind = (method) =>
      EmbeddedRoot ? (App, props) => root[method](EmbeddedRoot, { App, props }) : root[method].bind(root);
    const unmount = () => {
      // The iterator also visits passive tasks appended by root.unmount().
      const tasks = [() => lifetime.dispose(), () => root.unmount()];
      teardown = tasks;
      try {
        runCleanups(tasks);
      } finally {
        teardown = undefined;
      }
    };
    return {
      lifetime,
      renderer: root.renderer,
      prepare: bind('prepare'),
      render: bind('render'),
      renderAsync: bind('renderAsync'),
      eventScope: root.eventScope.bind(root),
      dispatchEvent: root.dispatchEvent.bind(root),
      dispatchTransportEvent: root.dispatchTransportEvent.bind(root),
      flushTransport: root.flushTransport.bind(root),
      dispose: unmount,
      unmount,
      unmountAsync() {
        lifetime.dispose();
        return root.unmountAsync();
      },
    };
  },
};
