// node bench-mini/quiet.mjs   exit 0 = quiet, 3 = not quiet
import { quiet } from './lib.mjs';
const ok = quiet();
console.log(ok ? 'QUIET' : 'NOT QUIET');
process.exit(ok ? 0 : 3);
