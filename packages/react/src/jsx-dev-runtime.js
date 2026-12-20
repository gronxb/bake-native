// Keep named bindings in the initial HMR graph when React's runtime is CommonJS.
import { jsxDEV as reactJsxDEV, Fragment as ReactFragment } from 'react/jsx-dev-runtime';

export const jsxDEV = reactJsxDEV;
export const Fragment = ReactFragment;
