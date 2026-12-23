import { View } from '@bake-native/octane';
import { bold, font, Host, Text, VStack } from '@bake-native/octane/ui/swift-ui';

const system = font({ size: 24 });
const brand = font({ family: 'Brand', size: 24 });
const weight = font({ weight: 'bold' });
const light = font({ weight: 'light' });

function Row(props) @{
  <View onLayout={props.onLayout}>
    <Host matchContents>
      <VStack modifiers={props.around}><Text modifiers={props.text}>{'WWWWWi'}</Text></VStack>
    </Host>
  </View>
}

// The first four have no bundle font: they show what the same modifiers give without it.
export function SwiftRows(props) @{
  <View style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
    <Row onLayout={props.measure('swift regular')} around={[]} text={[system]} />
    <Row onLayout={props.measure('swift bold')} around={[bold()]} text={[system]} />
    <Row onLayout={props.measure('swift weight')} around={[weight]} text={[system]} />
    <Row onLayout={props.measure('swift light')} around={[light]} text={[system]} />
    <Row onLayout={props.measure('swift bold around')} around={[brand, bold()]} text={[system]} />
    <Row onLayout={props.measure('swift weight around')} around={[brand, weight]} text={[system]} />
    <Row onLayout={props.measure('swift bold inside light')} around={[brand, light]} text={[bold(), system]} />
    <Row onLayout={props.measure('swift light inside bold')} around={[brand, bold()]} text={[light, system]} />
  </View>
}
