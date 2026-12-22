// make.ts --extra: an app outside the catalog as one more row of the Octane tab, after the
// catalog's rows, as examples/ios-brownfield/build-octane.sh's BAKE_EXTRA_EXAMPLES adds one. A
// fixture app (tests/registry-modules) then runs in the Brownfield app with its registry modules
// linked into :bakenative-app-modules. Tests: extra-rows.test.ts.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CATEGORIES } from '../brownfield-catalog.ts';

/** The values of every `--extra` in `argv`, in order. */
export function extraValues(argv) {
  const out = [];
  argv.forEach((a, i) => {
    if (a === '--extra') out.push(argv[i + 1]);
  });
  return out;
}

/** `<name>|<dir>|<title>|<description>` (the format of BAKE_EXTRA_EXAMPLES) as a row to build, or
 *  a list of problems. `taken`: the catalog's bundle names, which an extra row may not reuse. */
export function parseExtras(values, { root, taken = [] }) {
  const rows = [];
  const problems = [];
  for (const value of values) {
    const at = `--extra ${JSON.stringify(value ?? '')}`;
    if (typeof value !== 'string' || value.startsWith('--')) {
      problems.push(`${at}: give <name>|<dir>|<title>|<description>`);
      continue;
    }
    const [name, dir, title, ...rest] = value.split('|');
    const description = rest.join('|');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name ?? ''))
      problems.push(
        `${at}: the name is lowercase letters, digits and dashes (it is the bundle folder and the row \`--es open <name>\` opens)`,
      );
    else if (taken.includes(name) || rows.some((r) => r.name === name))
      problems.push(`${at}: ${name} is already a row`);
    if (!dir) problems.push(`${at}: no app directory`);
    else if (
      !existsSync(join(resolve(root, dir), 'bake.config.ts')) &&
      !existsSync(join(resolve(root, dir), 'package.json'))
    )
      problems.push(`${at}: ${dir} is not an app (no bake.config.ts or package.json)`);
    if (!title) problems.push(`${at}: no title`);
    rows.push({
      name,
      dir,
      title,
      description,
      project: resolve(root, dir ?? ''),
      fonts: { geist: true, mono: false },
    });
  }
  return problems.length ? { problems } : { rows };
}

/** The Octane tab's examples.json with the extra rows after the catalog's, as whole screens. */
export function withExtraRows(examplesJson, extras) {
  if (!extras.length) return examplesJson;
  const list = JSON.parse(examplesJson);
  for (const r of extras)
    list.push({
      name: r.name,
      category: CATEGORIES.apps,
      categoryOrder: Object.keys(CATEGORIES).indexOf('apps'),
      group: r.name,
      title: r.title,
      subtitle: r.description,
      section: 'screen',
      bundle: r.name,
      edgeToEdge: false,
      promo: false,
    });
  return JSON.stringify(list, null, 2) + '\n';
}
