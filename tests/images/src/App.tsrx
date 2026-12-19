import { Image, Text, View } from '@bake-native/octane';
import tallGif from './images/tall.gif';
import badgeSvg from './images/badge.svg';
import photoWebp from './images/photo.webp';
import photoJpg from './images/photo.jpg';
import photoPng from './images/photo.png';
// Images from bundle assets only (deterministic, no network): the parity5 images screen
// (tests/e2e/parity5/screens/Images.tsrx) as an app, plus text over a background image and an
// image below the first screen. tests/e2e/flicker checks that hydration changes no pixel.
import tileUrl from './images/tile.png';

const STRIP = [0, 1, 2, 3];
const TILES = Array.from({ length: 12 }, (_, i) => i);
const BACKDROP = Array.from({ length: 320 }, (_, i) => i);
const DOT = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3Ccircle cx=%2212%22 cy=%228%22 r=%226%22 fill=%22%23ffffff%22/%3E%3C/svg%3E';

export function App() @{
  <View accessibilityRole="main" class="page img-demo">
    <Text accessibilityRole="heading" class="demo-title">Images</Text>
    <View class="img-row">
      <Image class="img-natural" source={photoPng} alt="natural" />
      <Image source={photoPng} alt="width attribute" style={{ width: 60 }} />
      <Image resizeMode="stretch" source={photoPng} alt="both attributes" style={{ width: 90, height: 30 }} />
    </View>
    <View class="img-row">
      <Image resizeMode="contain" class="fit contain" source={photoPng} alt="contain" />
      <Image class="fit cover" source={photoPng} alt="cover" />
      <Image resizeMode="center" class="fit none" source={photoPng} alt="none" />
      <Image class="fit scale-down" source={photoPng} alt="scale-down" />
    </View>
    <View class="img-row">
      <Image class="fit cover pos-a" source={photoPng} alt="right bottom" />
      <Image resizeMode="center" class="fit none pos-b" source={photoPng} alt="20% 80%" />
      <Image resizeMode="contain" class="fit contain pos-c" source={tallGif} alt="left" />
      <Image class="round" source={photoJpg} alt="rounded" />
    </View>
    <View class="img-row">
      <Image class="fmt" source={photoJpg} alt="jpeg" />
      <Image class="fmt" source={photoWebp} alt="webp" />
      <Image class="fmt" source={tallGif} alt="gif" />
      <Image source={badgeSvg} alt="svg" />
      <Image source={DOT} alt="data url" />
      <Image source={tileUrl} alt="imported" style={{ width: 32 }} />
    </View>
    <View class="img-narrow">
      <Image class="fluid" source={photoPng} alt="fluid" />
    </View>
    <View class="img-row">
      <Image class="bg" source={photoPng} alt="" />
      <Image class="bg bg-contain" resizeMode="contain" source={photoPng} alt="" />
      <View aria-hidden="true" class="bg"><View class="tiles">
        @for (const i of TILES; key i) {
          <Image class="tile" source={tileUrl} alt="" />
        }
      </View></View>
      <View aria-hidden="true" class="bg bg-x">
        @for (const i of STRIP; key i) {
          <Image class="tile" source={tileUrl} alt="" />
        }
      </View>
      <View aria-hidden="true" class="bg bg-pos"><Image class="badge" source={badgeSvg} alt="" /></View>
    </View>
    <View class="bg-text">
      <View aria-hidden="true" class="pattern">
        @for (const i of BACKDROP; key i) {
          <Image class="small-tile" source={tileUrl} alt="" />
        }
      </View>
      <Text class="caption">Text over a background image</Text>
    </View>
    <View class="spacer"></View>
    <Image source={photoJpg} alt="lazy" style={{ width: 120, height: 80 }} />
  </View>
}
