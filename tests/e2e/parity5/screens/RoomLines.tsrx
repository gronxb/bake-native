// Run only, never for `main`: the texts of the simulator look for #532. Lines lower than their letters on two
// lines, and two ordinary texts as controls. Built only into the app-room-lines variant.
export function RoomLines() @{
  <view accessibilityRole="main" class="demo room-demo">
    <text class="low">Big gap</text>
    <text class="low clip">Dig gym</text>
    <text class="low">Gypsophila jug</text>
    <text class="low line">Bag jug</text>
    <text class="body half">Paid on Friday, 12 December</text>
    <text class="body whole">Sent on Monday, 14 January</text>
    <text class="low line far">Hug dog</text>
    <style>
      .room-demo { gap: 30px; padding-top: 30px; align-items: flex-start; }
      .low { width: 80px; font-size: 29.12px; line-height: 14px; font-weight: 600; }
      .clip { overflow: hidden; }
      .line { text-decoration: underline; }
      .far { text-underline-offset: 12px; }
      .body { width: 170px; font-size: 14px; line-height: 20px; }
      .half { min-height: 50px; }
      .whole { min-height: 60px; }
    </style>
  </view>
}
