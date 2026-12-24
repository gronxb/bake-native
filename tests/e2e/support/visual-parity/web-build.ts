// The Chromium page a native screen is compared with: `<example>/dist/web`. A page that is there
// counts only when its record names the checked-out commit, the present sources and the files on
// the disk. Else it is built again, or the run stops. Test processes share the pages, so one at a
// time checks and builds a page. The disk, git, the build and the lock are parameters.
import type { SourceState } from '../source-digest.ts';

/** What a finished build leaves beside the page. */
export interface WebBuildRecord {
  commit: string;
  /** `SourceState.digest` of the sources it was built from. */
  sources: string;
  /** The digest of the files it wrote. */
  output: string;
}

export interface WebBuildDeps {
  sources: () => SourceState;
  /** The digest of the page's files, or null when there is no page. */
  output: () => string | null;
  readRecord: () => WebBuildRecord | null;
  writeRecord: (record: WebBuildRecord) => void;
  removeRecord: () => void;
  build: () => Promise<void>;
  /** Waits until no other process checks or builds this page. */
  lock: () => Promise<() => void>;
  log: (line: string) => void;
}

/** Why a page has to be built again, or null when the one on the disk is right. */
export function rebuildReason(record: WebBuildRecord | null, now: SourceState, output: string | null): string | null {
  if (output === null) return 'there is none';
  if (!record) return 'nothing says what the one on the disk was built from';
  if (record.output !== output) return 'something else wrote the one on the disk';
  if (record.commit !== now.commit) return `the one on the disk is from commit ${record.commit.slice(0, 9)}`;
  if (record.sources !== now.digest) return 'the sources changed since';
  return null;
}

const from = ({ commit, changed }: SourceState) =>
  `commit ${commit.slice(0, 9)}${changed ? ` with ${changed} changed source file${changed === 1 ? '' : 's'}` : ''}`;

/** Makes sure the page of `example` is built from the present sources, and says which one is used. */
export async function ensureWebPage(example: string, deps: WebBuildDeps): Promise<WebBuildRecord> {
  const release = await deps.lock();
  try {
    const now = deps.sources();
    const record = deps.readRecord();
    const reason = rebuildReason(record, now, deps.output());
    if (reason === null) {
      deps.log(`Chromium page of ${example}: the one on the disk, built from ${from(now)}`);
      return record!;
    }
    deps.log(`Chromium page of ${example}: building it from ${from(now)} (${reason})`);
    // A build that is broken off must not leave the old record beside new files.
    deps.removeRecord();
    await deps.build();
    const output = deps.output();
    if (output === null) throw new Error(`bake build --target web wrote no page for ${example}`);
    const after = deps.sources();
    if (after.commit !== now.commit || after.digest !== now.digest)
      throw new Error(`The sources changed while the Chromium page of ${example} was built: run again`);
    const built = { commit: now.commit, sources: now.digest, output };
    deps.writeRecord(built);
    return built;
  } finally {
    release();
  }
}
