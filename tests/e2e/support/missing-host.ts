import { selectedTargets } from '../mobile-run.ts';

export type Missing = { platform: 'ios' | 'macos' | 'windows'; reason: string; issue: number };

export const PARITY5_MAC: Missing = {
  platform: 'macos',
  reason: 'its test host Parity5Mac was removed',
  issue: 669,
};
export const FIRST_FRAME_MAC: Missing = {
  platform: 'macos',
  reason: 'its test host FirstFrameMac was removed',
  issue: 652,
};
export const noInspect = (platform: 'ios' | 'windows'): Missing => ({
  platform,
  reason: 'no host answers `bake inspect` or has a driven clock',
  issue: 669,
});

export const missingMessage = ({ platform, reason, issue }: Missing) =>
  `${platform} is not covered: ${reason} (#${issue})`;

/**
 * For a pipeline config: the targets that no host in this repository can run. A run that asks for one
 * stops with the reason. A run of all targets says what it leaves out, so it never looks as if it
 * had covered them.
 */
export function withoutHosts(
  missing: Missing[],
  { selected = selectedTargets(), note = console.warn }: { selected?: string[]; note?: (line: string) => void } = {},
): void {
  const asked = missing.filter(({ platform }) => selected.includes(platform));
  if (asked.length > 0) throw new Error(asked.map(missingMessage).join('\n'));
  // A worker loads the config too; only the main process speaks.
  if (selected.length === 0 && typeof process.send !== 'function') for (const m of missing) note(missingMessage(m));
}
