import { createContext, useContext } from 'react';
import { documentRoot } from '@bake-native/core/host';

export const RootContext = createContext(null);

export function useAppState() {
  return (useContext(RootContext) ?? documentRoot()).appState;
}

export function useAlert() {
  return (useContext(RootContext) ?? documentRoot()).alert;
}
