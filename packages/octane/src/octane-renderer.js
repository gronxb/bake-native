// Side-effect-free Octane native renderer adapter shared by `@bake-native/octane/renderer` and
// `@bake-native/octane/test`.
import { createUniversalRoot, universalHostTemplates } from 'octane/universal/native';

export const octaneRenderer = {
  reservedRootProps: ['then', 'toJSON', 'constructor', '$$typeof'],
  isInactiveListenerError: (e) => String(e?.message).includes('inactive universal event listener'),
  createRoot(driver, options) {
    const directEnabled = typeof __BAKE_DIRECT__ !== 'undefined' && __BAKE_DIRECT__;
    const hostTemplates = typeof __BAKE_HOST_TEMPLATES__ !== 'undefined' && __BAKE_HOST_TEMPLATES__;
    const mutableBatches = Boolean(driver.signal);
    const mutations = driver.signal?.createHostMutations(directEnabled);
    return createUniversalRoot(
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
      options,
    );
  },
};
