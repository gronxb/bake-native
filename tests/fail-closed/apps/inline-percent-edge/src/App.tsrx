// expect: css-inline-percent-edge

export function App() @{
  <>
    <bake-text>Name <bake-text class="tag">value</bake-text></bake-text>
    <style>.tag { padding: 0 5%; }</style>
  </>
}
