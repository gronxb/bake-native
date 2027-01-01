// The host of the commit tests, with the rule of the new bridge: the outermost call runs the microtasks, also after an error.
import { readFileSync as r, writeFileSync as w } from 'node:fs';
const f = process.argv[2]; const s = r(f, 'utf8'); const a = s.indexOf('  const bridge = (work'); const b = s.indexOf('  const dispatch = (key', a); if (a < 0 || b < 0) throw Error('changed');
w(f, s.slice(0, a) + `  let depth = 0;
  const bridge = (work: () => void) => {
    depth++;
    const report = (error: unknown) => errors.push((error as Error).message);
    try { work(); } catch (error) { report(error); }
    for (let k = 0; k < 100 && depth === 1; k++) {
      try { while (microtasks.length) microtasks.shift()!(); break; } catch (error) { report(error); }
    }
    depth--;
  };
` + s.slice(b));
