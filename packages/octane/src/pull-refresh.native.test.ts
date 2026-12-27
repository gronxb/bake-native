import { refreshCases } from '../../core/test/pull-refresh-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

// The two props are an error until the last target has them. The page runs outside of Vitest's modules, so the
// contract of its List is reached the same way.
const contract = `export * from ${JSON.stringify(import.meta.resolve('@bake-native/core/host'))}`;
const { SHARED_LIST_PROPS } = await import('data:text/javascript,' + encodeURIComponent(contract));
SHARED_LIST_PROPS.push('refreshing', 'onRefresh');
const { App } = await loadPrimitives('ios', '../test/pull-refresh');
refreshCases(octaneRenderer, App);
