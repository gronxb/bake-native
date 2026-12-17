// expect: css-text-decoration
// target: android

export function App() @{
  <div style={{ position: 'sticky', zIndex: 2, textDecorationLine: 'overline' }}>Header</div>
}
