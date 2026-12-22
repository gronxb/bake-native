import { createContext, useContext } from 'octane/universal/native';
import { createRootHook } from './root-context.js';
export * from '@bake-native/core';
export const useAlert = createRootHook(createContext, useContext, 'alert');
export const useAppState = createRootHook(createContext, useContext, 'appState');
