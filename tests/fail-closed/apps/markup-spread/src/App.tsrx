// expect: markup-spread

export function App() @{
  const rest = globalThis.__bakeProps ?? {};
  // bake-allow aot-control-flow -- the spread is what this fixture checks: the native build error for it
  <bake-container {...rest}>Spread</bake-container>
}
