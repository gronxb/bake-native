import { useEffect, useState } from 'react';
import { all } from './all';
import { cost, count } from './cost';
import { locales } from './locales';
import { rules } from './rules';
export default function App() {
  const [done, setDone] = useState('');
  useEffect(() => {
    // The root props of the start (BakeE2EProps); a bake never runs this effect.
    const what = (globalThis as { __bakeInitialProps?: { cost?: string } }).__bakeInitialProps?.cost;
    // Half a second after the first screen, so that the start of the app does not run beside the clock.
    if (what?.startsWith('count-')) { setTimeout(() => count(Number(what.slice(6)), (line) => console.log(`INTLCOST ${line}`)), 500); return; }
    if (what) { setTimeout(() => { console.log(`INTLCOST ${cost(what)}`); setDone(what); }, 500); return; }
    const rows = all();
    for (let i = 0; i < rows.length; i += 10) console.log(`NUMROW ${JSON.stringify([i, rows.slice(i, i + 10).map((r) => r[1])])}`);
    console.log(`NUMROW END ${rows.length}`);
    for (const row of rules()) console.log(`NUMRULE ${JSON.stringify(row)}`);
    for (const row of locales()) console.log(`NUMLOC ${JSON.stringify(row)}`);
    console.log('NUMLOC END');
    setDone(`${rows.length} rows`);
  }, []);
  return <view style={{ padding: 24, backgroundColor: 'white', flexGrow: 1 }}><text style={{ fontSize: 22, color: 'black' }}>{done}</text></view>;
}
