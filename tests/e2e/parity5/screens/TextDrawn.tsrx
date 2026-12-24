// parity5 (app-text-drawn), not for `main`: wrapped texts of #1008 for a reader, on a device next to Chromium.
// Native refuses `text-align: justify` (css-text-justify), so a justified text is only in TextLinePictures.kt.

export function TextDrawn() @{
  <view accessibilityRole="main" class="demo rtl-demo">
    <text class="drawn rtl">שלום עולם, זוהי פסקה ארוכה שנשברת על פני כמה שורות בתוך כרטיס צר.</text>
    <text class="drawn line">Each line of this text ends at a space, and the last one is short.</text>
    <text class="drawn rtl line">שלום עולם, זוהי פסקה ארוכה שנשברת על פני כמה שורות בתוך כרטיס צר.</text>
    <style>
      .drawn { margin: 0; width: 220px; font-size: 16px; line-height: 24px; color: #1d1d1f; background-color: #e3edff; }
      .rtl { direction: rtl; }
      .line { text-decoration: underline; }
    </style>
  </view>
}
