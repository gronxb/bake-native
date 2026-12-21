// Poster-only first frames, with the same sizing, clipping and object fit as the image controls.
// No playback. Without a poster the default replaced box is 300 by 150.
import photo from './images/photo.png';
import tileUrl from './images/tile.png';
export function Video() @{
  <view accessibilityRole="main" class="demo vid-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Video</text>
    <view class="vid-row">
      <image class="vid contain" source={photo} />
      <image class="vid contain" source={photo} style={{ width: 60 }} />
      <image class="vid contain" source={photo} style={{ width: 90, height: 30 }} />
    </view>
    <view class="vid-row">
      <image class="vid contain vfit" source={photo} />
      <image class="vid contain vfit cover" source={photo} />
      <image class="vid contain vfit fill" source={photo} />
      <image class="vid contain vfit none pos" source={photo} />
    </view>
    <view class="vid-row">
      <image class="vid contain round" source={photo} />
      <image class="vid contain vfit cover top-left" source={tileUrl} />
    </view>
    <view class="vid-row">
      <view class="vid" style={{ width: 120, height: 150 }} />
      <view class="vid" style={{ width: 300, height: 40 }} />
    </view>
    <view class="vid-narrow">
      <image class="vid contain fluid" source={photo} />
    </view>
    <view class="vid-row">
      <image class="vid contain" source={photo} style={{ width: 90, height: 30 }} alt="twin 90x30" />
      <image class="vid round" source={photo} alt="twin round" />
      <image class="vid vfit cover top-left" source={tileUrl} alt="twin tile" />
    </view>
    <view class="vid-narrow">
      <image class="vid fluid" source={photo} alt="twin fluid" />
    </view>
    <style>
      .vid-demo { gap: 8px; }
      .vid-row { display: flex; flex-direction: row; gap: 6px; align-items: flex-start; flex-wrap: wrap; }
      .vid { display: block; background-color: #e0e0e0; }
      .vfit { width: 64px; height: 64px; }
      .contain { object-fit: contain; }
      .cover { object-fit: cover; }
      .fill { object-fit: fill; }
      .none { object-fit: none; }
      .pos { object-position: right 6px bottom 4px; }
      .top-left { object-position: left top; }
      .round { width: 100px; height: 48px; object-fit: cover; border-radius: 14px; border: 3px solid #37474f; padding: 2px; background-color: #ffe082; }
      .vid-narrow { width: 90px; background-color: #f3e5f5; }
      .fluid { max-width: 100%; }
    </style>
  </view>
}
