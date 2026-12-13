declare module '*.jpg' {
  const source: string;
  export default source;
}

// The native pointer event target supports capture without the browser DOM library.
interface HTMLButtonElement {
  setPointerCapture(pointerId: number): void;
}
