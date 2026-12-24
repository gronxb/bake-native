/** @jsxImportSource @bake-native/react */
import { Image, ImageBackground, Text, View } from '@bake-native/react';
import photoPng from './images/photo.png';
import photoJpg from './images/photo.jpg';
import photoWebp from './images/photo.webp';
import tallGif from './images/tall.gif';
import badgeSvg from './images/badge.svg';
import tileUrl from './images/tile.png';
import tileBackdropUrl from './images/tile-backdrop.png';
import './styles.css';

// The React version of tests/images (src/App.tsrx): images from bundle assets only
// (deterministic, no network), plus text over a background image and an image below the first
// screen. src/images is a copy of the Octane app's (bake build copies assets from inside the
// project only), imported: a React screen names its assets by import.
const STRIP = [0, 1, 2, 3];
const TILES = Array.from({ length: 12 }, (_, i) => i);
const DOT =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3Ccircle cx=%2212%22 cy=%228%22 r=%226%22 fill=%22%23ffffff%22/%3E%3C/svg%3E';
// One color, and smaller than the box it fills.
const HERO =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2220%22%3E%3Crect width=%2240%22 height=%2220%22 fill=%22%237e22ce%22/%3E%3C/svg%3E';
const APNG_DOT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAIAAAACAAAAAAAAAAAAHgD6AAAvl+T/AAAABFJREFUeJxjYOis/o8XjwwFAAoGgMEdrIHGAAAAGmZjVEwAAAABAAAACAAAAAgAAAAAAAAAAAB4A+gAACUseSgAAAAWZmRBVAAAAAJ4nGNQTX79Hx9mGBkKAFT4nIFoF0d+AAAAAElFTkSuQmCC';

export default function App() {
  return (
    <View accessibilityRole="main" className="page img-demo">
      <Text accessibilityRole="heading" className="demo-title">
        Images
      </Text>
      <View className="img-row">
        <image className="img-natural" source={photoPng} alt="natural" />
        <Image source={photoPng} alt="width attribute" style={{ width: 60 }} />
        <Image resizeMode="stretch" source={photoPng} alt="both attributes" style={{ width: 90, height: 30 }} />
      </View>
      <View className="img-row">
        <Image resizeMode="contain" className="fit contain" source={photoPng} alt="contain" />
        <Image className="fit cover" source={photoPng} alt="cover" />
        <Image className="fit none" source={photoPng} alt="none" />
        <Image resizeMode="center" className="fit scale-down" source={photoPng} alt="scale-down" />
      </View>
      <View className="img-row">
        <Image className="fit cover pos-a" source={photoPng} alt="right bottom" />
        <Image className="fit none pos-b" source={photoPng} alt="20% 80%" />
        <Image resizeMode="contain" className="fit contain pos-c" source={tallGif} alt="left" />
        <Image className="round" source={photoJpg} alt="rounded" />
      </View>
      <View className="img-row">
        <Image className="fmt" source={photoJpg} alt="jpeg" />
        <Image className="fmt" source={photoWebp} alt="webp" />
        <Image className="fmt" source={tallGif} alt="gif" />
        <Image source={badgeSvg} alt="svg" />
        <Image source={DOT} alt="data url" />
        <Image source={tileUrl} alt="imported" style={{ width: 32 }} />
      </View>
      <View className="img-narrow">
        <Image className="fluid" source={photoPng} alt="fluid" />
      </View>
      <View className="img-row">
        <Image className="bg" source={photoPng} alt="" />
        <Image className="bg bg-contain" resizeMode="contain" source={photoPng} alt="" />
        <View aria-hidden="true" className="bg">
          <View className="tiles">
            {TILES.map((i) => (
              <image key={i} className="tile" source={tileUrl} alt="" />
            ))}
          </View>
        </View>
        <View aria-hidden="true" className="bg bg-x">
          {STRIP.map((i) => (
            <image key={i} className="tile" source={tileUrl} alt="" />
          ))}
        </View>
        <View aria-hidden="true" className="bg bg-pos">
          <Image className="badge" source={badgeSvg} alt="" />
        </View>
      </View>
      <View className="bg-text">
        <View aria-hidden="true" className="pattern">
          <Image className="pattern-img" source={tileBackdropUrl} alt="" />
        </View>
        <Text className="caption">Text over a background image</Text>
      </View>
      <View className="scroll-strip" testID="scroll-media-strip">
        <Image source={DOT} alt="scroll svg" style={{ width: 48, height: 32 }} />
        <Image source={APNG_DOT} alt="animated apng" style={{ width: 32, height: 32 }} />
        <View className="scroll-pad" />
      </View>
      <View className="inline-media-line">
        <Text>InlineStart</Text>
        <View className="inline-flex-icon">
          <Image source={DOT} alt="inline flex icon" style={{ width: 24, height: 16 }} />
        </View>
        <View className="inline-block-icon">
          <Image source={DOT} alt="inline block icon" style={{ width: 24, height: 16 }} />
        </View>
        <Text>InlineEnd</Text>
      </View>
      <View className="inline-media-box">
        <View className="inline-media-hdr">Inline badge</View>
        <View className="inline-flex-badge" testID="inline-flex-badge">
          <Image source={DOT} alt="badge icon" style={{ width: 16, height: 16 }} />
          <Text>Chip</Text>
        </View>
      </View>
      <View className="svg-fill-stage" testID="svg-fill-stage">
        <svg className="svg-fill-class" data-testid="svg-fill-class" width="36" height="36" viewBox="0 0 36 36">
          <rect width="36" height="36" />
        </svg>
        <svg data-testid="svg-fill-var-attr" width="36" height="36" viewBox="0 0 36 36" fill="var(--svg-brand-green)">
          <rect width="36" height="36" />
        </svg>
        <svg data-testid="svg-fill-var-child" width="36" height="36" viewBox="0 0 36 36">
          <path className="svg-fill-child-var" fill="#000000" d="M0 0h36v36H0z" />
        </svg>
      </View>
      <Text className="svg-fill-sentinel" testID="svg-fill-sentinel">
        SVG fill swatches
      </Text>
      <ImageBackground className="hero" testID="hero" source={HERO} alt="hero picture">
        <Text className="hero-title">Hero title</Text>
      </ImageBackground>
      <Text>Text on a picture that fills its box</Text>
      <View className="spacer"></View>
      <Image source={photoJpg} alt="lazy" style={{ width: 120, height: 80 }} />
    </View>
  );
}
