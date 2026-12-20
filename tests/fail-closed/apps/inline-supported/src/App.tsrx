// expect: (none)
// Nested Text supports typography and box styles without inline-block layout.

export function App() @{
  <>
    <bake-text class="intro">Hello <bake-text class="badge">new</bake-text> world, <bake-text class="big">bigger</bake-text> and <bake-text class="low">2</bake-text>.{'\n'}Second line <bake-text class="pad">padded</bake-text></bake-text>
    <bake-container><bake-text>Name</bake-text><bake-textinput value="x" /></bake-container>
    <bake-container><bake-text class="badge">alone</bake-text></bake-container>
    <style>
      .intro { text-align: center; line-height: 24px; }
      .badge { padding: 2px 6px; background-color: #eef; }
      .big { font-size: 24px; }
      .low { font-size: 12px; }
      .pad { padding: 0 4px; border: 1px solid #000; background-color: #ffe; }
    </style>
  </>
}
