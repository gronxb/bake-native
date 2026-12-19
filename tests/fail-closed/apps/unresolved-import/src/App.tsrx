// expect: unresolved-import
// target: android

export function App() @{
  <button onClick={(event) => import(event.target.id)}>Load</button>
}
