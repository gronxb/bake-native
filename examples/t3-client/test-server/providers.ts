// The models the test server offers. The names are made up: nothing here runs a model.
import { ProviderDriverKind, ProviderInstanceId } from '@t3tools/contracts/providerInstance';
import type { ServerProvider } from '@t3tools/contracts/server';

const provider = (
  instanceId: string,
  driver: string,
  displayName: string,
  models: readonly (readonly [slug: string, name: string])[],
  fields: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(driver),
  displayName,
  enabled: true,
  installed: true,
  version: '1.0.0',
  status: 'ready',
  auth: { status: 'authenticated' },
  checkedAt: '2026-01-01T00:00:00.000Z',
  models: models.map(([slug, name]) => ({ slug, name, isCustom: false, capabilities: null })),
  slashCommands: [],
  skills: [],
  ...fields,
});

/** The sample threads use the first model of the first provider. */
export const PROVIDERS: readonly ServerProvider[] = [
  provider('codex', 'codex', 'First provider', [
    ['gpt-5.4', 'Model A'],
    ['model-b', 'Model B'],
  ]),
  provider('second', 'claudeAgent', 'Second provider', [['model-c', 'Model C']]),
  provider('signed-out', 'cursor', 'Signed out', [['model-d', 'Model D']], { auth: { status: 'unauthenticated' } }),
];
