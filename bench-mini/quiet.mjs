// node bench-mini/quiet.mjs [minutes]   exit 0 = quiet, 3 = not quiet, or the owner's cleaning job comes within `minutes`
import { quiet, waitForCleaning } from './lib.mjs';
const wait = waitForCleaning(Number(process.argv[2] ?? 0));
if (wait) {
  console.log(`the cleaning job hu-load comes first: call again in ${wait} minutes`);
  process.exit(3);
}
const ok = quiet();
console.log(ok ? 'QUIET' : 'NOT QUIET');
process.exit(ok ? 0 : 3);
