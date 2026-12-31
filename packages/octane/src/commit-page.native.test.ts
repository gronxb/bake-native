import { commitPageCases } from '../../core/test/commit-page-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/commit-page');
commitPageCases(octaneRenderer, App);
