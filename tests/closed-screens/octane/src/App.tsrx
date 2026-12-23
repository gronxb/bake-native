import { ScrollView, Text, View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';

const ROUNDS = 20;
// Each row is a View and a Text, so this is at least 1,000 nodes.
const ROWS = Array.from({ length: 500 }, (_, i) => i);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** One line for the log and the screen: what Hermes holds and how often it collected. */
function report(step) {
  const s = typeof HermesInternal !== 'undefined' ? HermesInternal.getInstrumentedStats() : {};
  const gc = s.js_gcSpecific ?? {};
  const line = `N547 step=${step} external=${s.js_externalBytes} allocated=${s.js_allocatedBytes} heap=${s.js_heapSize} collections=${s.js_numGCs} young=${gc.js_numYGCollections} old=${gc.js_numOGCollections} maxGCTime=${s.js_maxGCTime}`;
  console.log(line);
  return line;
}

function collect() {
  if (typeof gc !== 'undefined') gc();
}

export function App() @{
  const [open, setOpen] = useState(false);
  const [line, setLine] = useState('N547 step=wait');

  useEffect(() => {
    const round = async () => {
      setOpen(true);
      await wait(400);
      setOpen(false);
      await wait(400);
    };
    // Each state change is also a commit, and a commit frees the nodes that Hermes gave back.
    const settle = async (step) => {
      collect();
      await wait(1000);
      setLine('N547 step=settle-' + step);
      await wait(1000);
      setLine(report(step));
    };
    const run = async () => {
      await wait(3000);
      await round();
      await settle('start');
      await wait(6000);
      // One open screen, for the native memory of a node with its view.
      setOpen(true);
      await wait(2000);
      setLine(report('open'));
      await wait(6000);
      setOpen(false);
      await wait(1000);
      await settle('again');
      await wait(6000);
      for (let i = 1; i <= ROUNDS; i++) {
        await round();
        report('round-' + i);
      }
      setLine(report('closed'));
      await wait(60000);
      report('idle');
      await wait(20000);
      // The four cases differ only in these two calls. All of them make the same commits and waits.
      const native = typeof __bn547 !== 'undefined' ? __bn547 : null;
      const mode = native ? native() : 'missing';
      const start = Date.now();
      if (mode === 'collect' || mode === 'both') collect();
      const collected = Date.now();
      await wait(1000);
      setLine('N547 step=act-1');
      await wait(1000);
      setLine('N547 step=act-2');
      await wait(1000);
      const before = Date.now();
      const purged = mode === 'purge' || mode === 'both' ? native(true) : 'no';
      const after = Date.now();
      await wait(1000);
      console.log(`N547 mode=${mode} collectMs=${collected - start} purgeMs=${after - before} purged=${purged}`);
      setLine(report('acted'));
    };
    run();
  }, []);

  <View class="page">
    <Text class="line" testID="line">{line}</Text>
    @if (open) {
      <ScrollView class="screen">
        @for (const row of ROWS; key row) {
          <View class="row"><Text>{'Row ' + row}</Text></View>
        }
      </ScrollView>
    }
  </View>
}
