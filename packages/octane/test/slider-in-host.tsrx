import { Column, Host, Slider } from '../src/ui/swift-host.tsrx';

export function SliderInHost(props) @{
  <Host><Column><Slider {...props} /></Column></Host>
}
