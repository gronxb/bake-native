// parity5: images against Chrome. Bundle assets of every format (PNG, JPEG, GIF's first
// frame, WebP, SVG), an imported asset and a data: URL; natural size, explicit width and height
// dimensions and their ratio, CSS sizes with max-width, every `object-fit`, `object-position`,
// `border-radius` clipping with border and padding, and `background-image: url()` with
// `background-size` / `-position` / `-repeat`. Built only into the `images` variant
// (tests/e2e/parity5/variants.ts), which shows it first. No network: deterministic.
import photo from './images/photo.png';
import jpeg from './images/photo.jpg';
import webp from './images/photo.webp';
import tall from './images/tall.gif';
import badge from './images/badge.svg';
import tileUrl from './images/tile.png';

const DOT = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3Ccircle cx=%2212%22 cy=%228%22 r=%226%22 fill=%22%23ffffff%22/%3E%3C/svg%3E';

export function Images() @{
  <view accessibilityRole="main" class="demo img-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Images</text>
    <view class="img-row">
      <image class="img-natural" source={photo} alt="natural" />
      <image source={photo} style={{ width: 60 }} alt="width attribute" />
      <image source={photo} style={{ width: 90, height: 30, objectFit: 'fill' }} alt="both attributes" />
    </view>
    <view class="img-row">
      <image class="fit contain" source={photo} alt="contain" />
      <image class="fit cover" source={photo} alt="cover" />
      <image class="fit none" source={photo} alt="none" />
      <image class="fit scale-down" source={photo} alt="scale-down" />
    </view>
    <view class="img-row">
      <image class="fit cover pos-a" source={photo} alt="right bottom" />
      <image class="fit none pos-b" source={photo} alt="20% 80%" />
      <image class="fit contain pos-c" source={tall} alt="left" />
      <image class="round" source={jpeg} alt="rounded" />
    </view>
    <view class="img-row">
      <image class="fmt" source={jpeg} alt="jpeg" />
      <image class="fmt" source={webp} alt="webp" />
      <image class="fmt" source={tall} alt="gif" />
      <image source={badge} alt="svg" />
      <image source={DOT} alt="data url" />
      <image source={tileUrl} style={{ width: 32 }} alt="imported" />
    </view>
    <view class="img-row">
      <image class="shrink contain" source={photo} style={{ width: 90, height: 30 }} alt="downscaled 2.67x" />
      <image class="shrink" source={photo} style={{ width: 45, height: 30 }} alt="downscaled 2.67x fill" />
      <image class="shrink" source={photo} style={{ width: 24, height: 16 }} alt="downscaled 5x" />
    </view>
    <view class="img-narrow">
      <image class="fluid" source={photo} style={{ width: 120 }} alt="fluid" />
    </view>
    <view class="img-row">
      <view class="bg bg-cover"></view>
      <view class="bg bg-contain"></view>
      <view class="bg bg-tile"></view>
      <view class="bg bg-x"></view>
      <view class="bg bg-pos"></view>
    </view>
    <style>
      .img-demo { gap: 8px; }
      .img-row { display: flex; flex-direction: row; gap: 6px; align-items: flex-start; flex-wrap: wrap; }
      .fit { width: 64px; height: 64px; background-color: #e0e0e0; }
      .contain { object-fit: contain; }
      .cover { object-fit: cover; }
      .none { object-fit: none; }
      .scale-down { object-fit: scale-down; }
      .pos-a { object-position: right bottom; }
      .pos-b { object-position: 20% 80%; }
      .pos-c { object-position: left; }
      .round { width: 70px; height: 50px; object-fit: cover; border-radius: 16px; border: 3px solid #37474f; padding: 2px; background-color: #ffe082; }
      .fmt { width: 60px; }
      .shrink { background-color: #e0e0e0; }
      .img-narrow { width: 90px; background-color: #f3e5f5; }
      .fluid { max-width: 100%; height: auto; display: block; }
      .bg { width: 64px; height: 48px; border: 2px solid #455a64; border-radius: 8px; background-color: #fff3e0; }
      .bg-cover { background-image: url(./images/photo.png); background-size: cover; background-position: center; }
      .bg-contain { background: #e8eaf6 url(./images/photo.png) center / contain no-repeat; }
      .bg-tile { background-image: url(./images/tile.png); }
      .bg-x { background-image: url(./images/tile.png); background-repeat: repeat-x; background-position: 0 50%; }
      .bg-pos { background-image: url(./images/badge.svg); background-repeat: no-repeat; background-position: right 4px bottom 4px; background-size: 24px; }
    </style>
  </view>
}
