// expect: css-inline-formatting

export function App() @{
  <>
    <bake-container>Next <bake-text class="badge">3</bake-text><bake-text>More</bake-text></bake-container>
    <style>.badge { display: inline-block; }</style>
  </>
}
