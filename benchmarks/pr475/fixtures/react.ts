import { createElement } from 'react';

const style = { width: 160, height: 32 };
export function App({ label = '1000' }: { label?: string }) {
  return createElement('bake-text', { style }, label);
}
