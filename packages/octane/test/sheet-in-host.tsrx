import { BottomSheet, Host } from '../src/ui/swift-host.tsrx';

export function SheetInHost(props) @{
  <Host><BottomSheet {...props}>Body</BottomSheet></Host>
}
