import { createContext, useContext } from 'octane/universal/native';
import { createAppStateHook } from './root-context.js';
export * from '@bake-native/core';
export const useAppState = createAppStateHook(createContext, useContext);
