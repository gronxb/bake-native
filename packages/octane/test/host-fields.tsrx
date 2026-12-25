import { Column, Host, TextInput } from '../src/ui/index.tsrx';

export function Fields() @{
  <Host>
    <Column spacing={8}>
      <TextInput accessibilityLabel="Name" />
      <TextInput accessibilityLabel="City" />
    </Column>
  </Host>
}
