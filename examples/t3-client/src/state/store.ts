// A value a screen can show and follow. The screens know only this, never T3 Code's own atoms,
// because the first screen is drawn at build time without the connection code.
export interface Store<A> {
  get(): A;
  subscribe(listener: () => void): () => void;
}
