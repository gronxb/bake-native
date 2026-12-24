# One-off, never committed: the React page shows how long each press was held and whether its look was drawn.
p='tests/pressed-look/react/src/App.tsx'; s=open(p).read()
def r(a,b):
    global s; assert s.count(a)==1,(s.count(a),a); s=s.replace(a,b)
r("const none = { in: 0, press: 0, out: 0 };\n","const none = { in: 0, press: 0, out: 0 };\nconst probe = { t0: 0, seen: false };\n")
r("  const note = (name: string, event: Event) => {\n","""  const [held, setHeld] = useState<string[]>([]);
  const note = (name: string, event: Event) => {
    if (event === 'in') { probe.t0 = Date.now(); probe.seen = false; }
    if (event === 'out') { const ms = Date.now() - probe.t0; const seen = probe.seen; setHeld((all) => [...all, `${ms}${seen ? 'L' : '-'}`]); }
""")
r("""      style={({ pressed }) =>
        !pressed
          ? null
          : look""","""      style={({ pressed }) =>
        !pressed
          ? null
          : (probe.seen = true) && look""")
r("""  const [on, setOn] = useState(false);
""","""  const [on, setOn] = useState(false);
  if (on) probe.seen = true;
""")
r("""        {list.join(', ')}
      </Text>
""","""        {list.join(', ')}
      </Text>
      <Text className="list" testID="held" onPress={() => setHeld([])}>{`held ${held.join(' ')}`}</Text>
""")
open(p,'w').write(s)
open('tests/e2e/scenarios/pressed-look/held-probe.e2e.ts','w').write("""import { test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { hold } from '../../support/hold.ts';
test('held probe', { tags: scenarioTags('pressed-look-react') }, async ({ app, device, platform, screen }: Fixtures) => {
  await openScenario({ app, device, platform }, 'pressed-look-react');
  const names = ['transform', 'opacity', 'z-index', 'at once', 'later', 'touchable'];
  for (const where of ['page', 'scroll']) {
    for (const name of names) await screen.getByTestId(`${where} ${name}`).tap();
    console.log('PROBE', where, 'taps', await screen.getByTestId('held').textContent());
    for (const name of names) await hold(screen, platform, screen.getByTestId(`${where} ${name}`), 300);
    console.log('PROBE', where, 'taps then holds', await screen.getByTestId('held').textContent());
    await screen.getByTestId('held').tap();
  }
});
""")
