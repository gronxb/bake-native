import { Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

export function App() @{
  const [field, setField] = useState('');
  const [area, setArea] = useState('');
  const [edits, setEdits] = useState('');
  const [sent, setSent] = useState('');
  const [blurs, setBlurs] = useState(0);
  const record = (event) => {
    const value = event.target.value;
    setEdits((previous) => previous + '/' + value);
  };

  <View class="page">
    <TextInput class="field" testID="field" accessibilityLabel="Name" placeholder="Name" value={field}
      onChangeText={setField}
      onChange={record}
      onBlur={() => setBlurs((n) => n + 1)} />
    <Text class="mirror" testID="field-mirror">{'field: ' + field}</Text>
    <TextInput multiline={true} class="area" testID="area" accessibilityLabel="Notes" placeholder="Notes" value={area}
      onChangeText={setArea} onChange={record} />
    <Text class="mirror" testID="area-mirror">{'area: ' + area}</Text>
    <TextInput class="field" accessibilityLabel="Keyboard traits" returnKeyType="send"
      onChange={record} onSubmitEditing={(e) => setSent(e.nativeEvent.text)} />
    <Text class="mirror" testID="edits">{'Edits' + edits}</Text>
    <Text class="mirror" testID="actions">{'Blurs ' + blurs + ' sent ' + (sent || '-')}</Text>
  </View>
}
