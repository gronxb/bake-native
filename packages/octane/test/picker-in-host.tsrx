import { Column, Host, Picker, PickerItem } from '../src/ui/swift-host.tsrx';

export function PickerInHost(props) @{
  <Host><Column><Picker {...props}><PickerItem value="a" label="A" /></Picker></Column></Host>
}

export function PickerAlone(props) @{
  <Picker {...props}><PickerItem value="a" label="A" /></Picker>
}
