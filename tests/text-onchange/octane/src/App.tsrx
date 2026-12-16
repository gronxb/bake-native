import { useState } from 'octane';

// The Octane version of ../react/src/App.tsx. Octane's handlers are the DOM's: onInput runs on
// every edit (the mirror lines), onChange on a commit: Return in the field, or focus leaving a
// field edited since it got focus (the counts, with the committed value).
// tests/e2e/scenarios/text-onchange drives it on each host.
export function App() @{
  const [field, setField] = useState('');
  const [area, setArea] = useState('');
  const [commits, setCommits] = useState({ field: 0, area: 0, value: '' });
  const commit = (name, value) => setCommits((c) => ({ ...c, [name]: c[name] + 1, value }));

  <main class="page">
    <input class="field" aria-label="Name" placeholder="Name" value={field}
      onInput={(e) => setField(e.target.value)} onChange={(e) => commit('field', e.target.value)} />
    <p class="mirror" data-testid="field-mirror">{'field: ' + field}</p>
    <textarea class="area" aria-label="Notes" placeholder="Notes" value={area}
      onInput={(e) => setArea(e.target.value)} onChange={(e) => commit('area', e.target.value)} />
    <p class="mirror" data-testid="area-mirror">{'area: ' + area}</p>
    <button type="button" class="done" aria-label="Done">Done</button>
    <p class="mirror" data-testid="commits">{'commits: field ' + commits.field + ', area ' + commits.area + ', last ' + commits.value}</p>
  </main>
}
