import { Image, Text, View } from '@bake-native/octane';
import badge from './images/badge.svg';
import photo from './images/photo.png';
import tile from './images/tile.png';

// app-inline-image only: an Image between words is one box of the line (CSS 2.2 §9.2.2, §10.8.1).
export function InlineImage() @{
  <View accessibilityRole="main" class="demo inline-image-demo">
    <Text accessibilityRole="heading" aria-level={2} class="demo-title">Images in a line</Text>
    <Text class="line">
      Paid with <Image class="icon" source={tile} alt="Visa" /> on Friday
    </Text>
    <Text class="line">
      Open <Text class="link"><Image class="icon" source={tile} alt="" /> the receipt</Text> now
    </Text>
    <Text class="line">
      Status <Text class="chip"><Image class="small" source={badge} alt="" /> sent</Text> to Kim
    </Text>
    <Text class="line">
      A photo <Image class="photo" source={photo} alt="Hills" /> makes its line higher
    </Text>
    <Text class="line narrow">
      Words before <Image class="icon" source={tile} alt="one" /> and between <Image class="icon" source={tile} alt="two" /> and after them wrap
    </Text>
    <Text class="line">
      Lowered <Image class="icon lowered" source={tile} alt="" /> and framed <Image class="framed" source={badge} alt="" /> icons
    </Text>
    <Text class="line cut">
      The words end before the image <Image class="icon" source={tile} alt="hidden" /> comes
    </Text>
  </View>
}
