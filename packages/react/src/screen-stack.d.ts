import type { ReactElement, ReactNode } from 'react';
import type { ScreenEntry, ScreenStackProps } from '@bake-native/screens';

export { TabBar } from './ui/index.js';

export declare function ScreenStack<T extends ScreenEntry>(props: ScreenStackProps<T, ReactNode>): ReactElement;
