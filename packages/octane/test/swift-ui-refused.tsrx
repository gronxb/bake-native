import { Host, Picker, Tab, TabView, Text, TextField, Toggle, tag } from '../src/swift-ui/index.tsrx';
import { useState } from 'octane';

// The page of `swift-ui-refused-cases.ts` in core.
export function App({ first, ready }) @{
  const [state, set] = useState(first);
  ready(set);

  <>
    @if (!state.away) {
      <Host>
        @if (!state.gone) {
          <Toggle label="Name" isOn={state.isOn} onIsOnChange={state.onIsOnChange} />
        }
        <Picker label="Sort" selection={state.selection} onSelectionChange={state.onSelectionChange}>
          <Text modifiers={[tag('name')]}>Name</Text>
          <Text modifiers={[tag('date')]}>Date</Text>
        </Picker>
        <TextField label="Filter" text="app" />
        <Text>{state.note ?? ''}</Text>
      </Host>
    }
    <Host>
      <Toggle label="Second" isOn={true} />
      <TabView selection={state.tab} onSelectionChange={state.onTabChange}>
        <Tab value="one" title="One" />
        <Tab value="two" title="Two" />
      </TabView>
    </Host>
  </>
}
