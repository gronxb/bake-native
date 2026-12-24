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
import { documentRoot, mountRootLifetime } from '@bake-native/core/host';
import { createEventScope } from './event-scope.js';
import { rootContext } from './root-context.js';

export const octaneRenderer = {
  reservedRootProps: ['then', 'toJSON', 'constructor', '$$typeof'],
  isInactiveListenerError: (e) => String(e?.message).includes('inactive universal event listener'),
  createRoot(driver, options) {
    const directEnabled = typeof __BAKE_DIRECT__ !== 'undefined' && __BAKE_DIRECT__;
    const hostTemplates = typeof __BAKE_HOST_TEMPLATES__ !== 'undefined' && __BAKE_HOST_TEMPLATES__;
    const mutableBatches = Boolean(driver.signal);
    const mutations = driver.signal?.createHostMutations(directEnabled);
    const later = options?.scheduleMicrotask ?? ((work) => queueMicrotask(work));
    let schedule = later;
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
      { ...options, scheduleMicrotask: (work) => schedule(work) },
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
      lifetime.dispose();
      root.unmount();
    };
    return {
      lifetime,
      renderer: root.renderer,
      prepare: bind('prepare'),
      render: bind('render'),
      renderAsync: bind('renderAsync'),
      eventScope: createEventScope(root.eventScope.bind(root)),
      dispatchEvent: root.dispatchEvent.bind(root),
      dispatchTransportEvent: root.dispatchTransportEvent.bind(root),
      flushTransport: root.flushTransport.bind(root),
      // Octane schedules the cleanups of `useEffect`. The host frees the runtime right after this, so they run here.
      dispose() {
        const waiting = [];
        const run = (work) => {
          try {
            work();
          } catch (error) {
            // Thrown here, it would keep the rest from running.
            queueMicrotask(() => {
              throw error;
            });
          }
        };
        schedule = (work) => waiting.push(work);
        run(unmount);
        schedule = later;
        waiting.forEach(run);
      },
      unmount,
      unmountAsync() {
        lifetime.dispose();
        return root.unmountAsync();
      },
    };
  },
};
