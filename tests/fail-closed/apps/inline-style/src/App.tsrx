// expect: css-text-decoration
// target: android

export function App() @{
  <bake-container style={{ position: 'sticky', zIndex: 2, textDecorationLine: 'overline' }}>Header</bake-container>
}
