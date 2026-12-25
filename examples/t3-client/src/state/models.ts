// The models a thread can use, as plain rows.
import type { ModelSelection } from '@t3tools/contracts/modelSelection';
import type { ServerProvider } from '@t3tools/contracts/server';

export interface ModelChoice {
  readonly key: string;
  readonly name: string;
  readonly provider: string;
  readonly selection: ModelSelection;
}

export const modelKey = (selection: ModelSelection) => `${selection.instanceId}:${selection.model}`;

/** The models that can run now: their provider is installed, switched on and signed in. */
export function modelChoices(providers: readonly ServerProvider[]): readonly ModelChoice[] {
  return providers
    .filter(
      (provider) =>
        provider.enabled &&
        provider.installed &&
        provider.availability !== 'unavailable' &&
        (provider.status === 'ready' || provider.status === 'warning') &&
        provider.auth.status !== 'unauthenticated',
    )
    .flatMap((provider) =>
      provider.models
        .filter((model) => !model.isLegacy)
        .map((model) => {
          const selection: ModelSelection = { instanceId: provider.instanceId, model: model.slug };
          return {
            key: modelKey(selection),
            name: model.name,
            provider: provider.displayName ?? provider.instanceId,
            selection,
          };
        }),
    );
}
