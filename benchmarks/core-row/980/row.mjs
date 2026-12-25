import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { counting } from '../../text-mount/share.mjs';

/**
 * The limit in us for one text: 1 % of the shortest first mount of the same page on iOS, shared by 1,000 texts. See rules.md.
 * `folder`: `<results>/main` of `run-980-ios.sh row`. A closed run, fewer than 4 starts or a start without a time throws.
 * Without a folder there is no number, and rows.mjs times nothing.
 */
export function limitsFrom(folder, read = (file) => readFileSync(file, 'utf8')) {
  if (!folder) return { fits: undefined, wrapped: undefined };
  const starts = counting(
    read(join(folder, 'ios-mount-control.jsonl')).trim().split('\n').map((line) => JSON.parse(line)),
    JSON.parse(read(join(folder, 'ios-mount-starts.json'))),
  );
  if (starts.length < 4) throw new Error(`${starts.length} starts of main, not 4`);
  const limit = (page) => {
    const times = starts.map(({ rows }) => rows[`text-${page}-mount firstCommitMs`]); // ns
    if (!times.every((ns) => ns > 0)) throw new Error(`a start of main has no time of ${page}`);
    return ((Math.min(...times) / 1000) * 0.01) / 1000;
  };
  return { fits: limit('fits'), wrapped: limit('wrapped') };
}

const limitUs = limitsFrom(process.env.MOUNT_STARTS);
const said = Object.entries(limitUs).map(([page, us]) => `${page} ${us?.toFixed(3) ?? 'none yet'}`);

export default {
  title: `the core row of #980, limits in us for one text: ${said.join(', ')}`,
  sides: {
    // The commit of `main` that is merged into the other side.
    main: '7c69509a987ac8d90cf1c8e23f4c7b1666e22644',
    pr980: 'fc03aa884aacc5d62a562881289e1e07aae9e84f',
  },
  decides: ['fits', 'wrapped'],
  limitUs,
};
