// expect: css-inline-relative

export function App() @{
  <>
    <bake-text>Price <bake-text class="up">9</bake-text> <bake-text class="badge">new</bake-text></bake-text>
    <style>.badge { display: inline-block; } .up { position: relative; top: -4px; }</style>
  </>
}
