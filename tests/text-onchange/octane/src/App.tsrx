import { Pressable, Text, TextInput, View } from '@bake-native/octane';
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

  <View class="page">
    <TextInput class="field" testID="field" accessibilityLabel="Name" placeholder="Name" value={field}
      onChangeText={setField} onChange={(e) => commit('field', e.target.value)} />
    <Text class="mirror" testID="field-mirror">{'field: ' + field}</Text>
    <TextInput multiline={true} class="area" testID="area" accessibilityLabel="Notes" placeholder="Notes" value={area}
      onChangeText={setArea} onChange={(e) => commit('area', e.target.value)} />
    <Text class="mirror" testID="area-mirror">{'area: ' + area}</Text>
    <Pressable class="done" testID="done" accessibilityLabel="Done"><Text>Done</Text></Pressable>
    <Text class="mirror" testID="commits">{'commits: field ' + commits.field + ', area ' + commits.area + ', last ' + commits.value}</Text>
  </View>
}
