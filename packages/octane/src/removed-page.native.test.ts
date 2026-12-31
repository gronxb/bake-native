import { removedPageCases } from '../../core/test/removed-page-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/removed-page');
removedPageCases(octaneRenderer, App);
