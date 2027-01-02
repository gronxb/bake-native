// node numbers.mjs <parent tree> <head tree> : the number of each word in both bundles, read from their own JavaScript.
import { pathToFileURL } from 'node:url';
for (const [name, root] of [['old', process.argv[2]], ['new', process.argv[3]]]) {
  const { ENUM_TABLES } = await import(pathToFileURL(root + '/packages/core/src/signal/inline-style-contract.js'));
  console.log(name, Object.entries(ENUM_TABLES.textAlign).map(([w, n]) => `${w}=${n}`).join(','));
}
